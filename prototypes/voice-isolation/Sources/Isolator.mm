#import "Isolator.h"
#import <Accelerate/Accelerate.h>
#include <onnxruntime/onnxruntime_cxx_api.h>
#include <array>
#include <cmath>
#include <vector>
#include <memory>

// Scicom agent/int8 graph contract. 16 kHz mono. Cache keys and values
// remain in their ring slots. Exclude expired slots with a causal attention mask.
namespace {
using Samples = std::vector<float>;
constexpr int H = 160, N = 320, B = 161, R = 999, D = 64, Heads = 6, Layers = 8;
struct GraphInputs {
    Ort::MemoryInfo cpu = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    std::vector<const char *> names;
    std::vector<Ort::Value> values;
    void add(const char *name, float *data, std::initializer_list<int64_t> shape) {
        size_t n = 1;
        for (auto d : shape) n *= d;
        names.push_back(name);
        values.push_back(Ort::Value::CreateTensor<float>(cpu,data,n,shape.begin(),shape.size()));
    }
    template<size_t Count> auto run(Ort::Session &s, const char *(&outputs)[Count]) {
        return s.Run(Ort::RunOptions{nullptr},names.data(),values.data(),values.size(),outputs,Count);
    }
};

class Engine {
    Ort::Env env{ORT_LOGGING_LEVEL_ERROR, "HereVoiceLab"};
    Ort::Session encoder{nullptr}, separator{nullptr};
    vDSP_DFT_Setup fwd = nullptr, inv = nullptr;
    float window[N], tail[H]{}, prior[H]{};
    Samples ring[16], state[6];
    // Delay the separated signal by 100 ms, so the detection decision covers
    // the onset of short words. Never replay the unfiltered microphone.
    static constexpr int Lead = 10;
    float delayed[Lead][H]{};
    int frame = 0, quiet = 51;
    int strongFrames = 0, candidateFrames = 0, shortHold = 0;
    float previousGain = 0;
    void spectrum(const float *x, float *re, float *im) {
        float v[N], z[N]{}, r[N], i[N];
        vDSP_vmul(x,1,window,1,v,1,N);
        vDSP_DFT_Execute(fwd,v,z,r,i);
        std::copy_n(r,B,re); std::copy_n(i,B,im);
    }
public:
    explicit Engine(const std::string &path) {
        Ort::SessionOptions options;
        options.SetIntraOpNumThreads(1);
        options.AddConfigEntry("session.intra_op.allow_spinning","0");
        encoder = Ort::Session(env,(path+"/enroll.onnx").c_str(),options);
        separator = Ort::Session(env,(path+"/step.onnx").c_str(),options);
        for (int i=0;i<N;i++) window[i] = sin(M_PI*i/N);
        for (auto &kv:ring) kv.resize(Heads*R*D);
        for (int i=0;i<6;i++) state[i].resize(i<4 ? 4096 : 384);
        fwd = vDSP_DFT_zop_CreateSetup(nullptr,N,vDSP_DFT_FORWARD);
        inv = vDSP_DFT_zop_CreateSetup(nullptr,N,vDSP_DFT_INVERSE);
        if (!fwd || !inv) throw std::runtime_error("DFT initialization failed");
    }
    ~Engine() { vDSP_DFT_DestroySetup(fwd); vDSP_DFT_DestroySetup(inv); }

    NSData *enroll(const float *samples, int n) {
        if (n < 3*16000 || n > 15*16000) throw std::runtime_error("3초 이상 말해 주세요.");
        int count = (n+H-1)/H + 1;
        Samples padded((count+1)*H), power(count*B), mask(count);
        std::copy_n(samples,n,padded.data()+H);
        int active = 0;
        for(int f=0;f<count;f++){
            float r[B], i[B], rms;
            float *x = padded.data()+f*H;
            vDSP_rmsqv(x,1,&rms,N);
            if(rms > .008f) active++;
            spectrum(x,r,i);
            for(int b=0;b<B;b++) power[f*B+b] = logf(1e-8f+r[b]*r[b]+i[b]*i[b]);
            mask[f] = f < n/H;
        }
        if(active < 150) throw std::runtime_error("조용한 곳에서 조금 더 크게 말해 주세요.");
        GraphInputs input;
        input.add("logpow",power.data(),{1,count,B});
        input.add("mask",mask.data(),{1,count});
        const char *outputs[]={"emb"};
        auto result=input.run(encoder,outputs);
        return [NSData dataWithBytes:result[0].GetTensorData<float>() length:256*sizeof(float)];
    }

    NSData *process(const float *x, int count, const float *embedding) {
        if (count<1 || count>10) throw std::runtime_error("Invalid block length");
        Samples re(count*B), im(count*B), cs(count*32), sn(count*32), bias(count*(R+count));
        Samples pcm((count+1)*H);
        std::copy_n(prior,H,pcm.data()); std::copy_n(x,H*count,pcm.data()+H);
        std::copy_n(pcm.data()+H*count,H,prior);
        for(int t=0;t<count;t++){
            spectrum(pcm.data()+H*t,&re[t*B],&im[t*B]);
            for(int j=0;j<32;j++){
                double phase=(frame+t)*pow(10000.,-j/32.);
                cs[t*32+j]=cos(phase); sn[t*32+j]=sin(phase);
            }
            for(int j=0;j<R+count;j++){
                int time = j<R ? frame-1-(frame-1-j+R)%R : frame+j-R;
                int age=frame+t-time;
                bias[t*(R+count)+j]=(time>=0 && age>=0 && age<=R) ? 0 : -1e9f;
            }
        }
        GraphInputs input;
        input.add("re",re.data(),{1,count,B}); input.add("im",im.data(),{1,count,B});
        input.add("emb",const_cast<float*>(embedding),{1,256});
        input.add("cos",cs.data(),{count,32}); input.add("sin",sn.data(),{count,32});
        input.add("bias",bias.data(),{1,1,count,R+count});
        const char *keys[]={"k0","v0","k1","v1","k2","v2","k3","v3","k4","v4","k5","v5","k6","v6","k7","v7"};
        for(int j=0;j<16;j++) input.add(keys[j],ring[j].data(),{1,Heads,R,D});
        const char *states[]={"hb0","cb0","hb1","cb1","hm0","cm0"};
        for(int j=0;j<6;j++) input.add(states[j],state[j].data(),{1,j<4?32:1,j<4?128:384});
        const char *outputs[]={"yre","yim","knew","vnew","hb0_out","cb0_out","hb1_out","cb1_out","hm0_out","cm0_out","gate"};
        auto out=input.run(separator,outputs);
        for(int j=0;j<6;j++) std::copy_n(out[4+j].GetTensorData<float>(),state[j].size(),state[j].data());
        Samples y(count*H);
        for(int t=0;t<count;t++,frame++){
            for(int j=0;j<2*Layers;j++) for(int h=0;h<Heads;h++){
                auto from=out[2+j%2].GetTensorData<float>()+((j/2*Heads+h)*count+t)*D;
                std::copy_n(from,D,&ring[j][(h*R+frame%R)*D]);
            }
            float a[N], b[N], v[N], scratch[N];
            std::copy_n(out[0].GetTensorData<float>()+t*B,B,a);
            std::copy_n(out[1].GetTensorData<float>()+t*B,B,b);
            for(int j=B;j<N;j++){a[j]=a[N-j]; b[j]=-b[N-j];}
            vDSP_DFT_Execute(inv,a,b,v,scratch);
            float src=0, kept=0;
            for(int j=0;j<H;j++){
                float value=tail[j]+v[j]*window[j]/N;
                y[t*H+j]=value;
                tail[j]=v[H+j]*window[H+j]/N;
                src+=pcm[t*H+j]*pcm[t*H+j]; kept+=value*value;
            }
            // Presence hysteresis from this model's serve configuration.
            float probability=1/(1+expf(-out[10].GetTensorData<float>()[t]));
            // A single 10 ms spike must not enable the long speech release.
            bool strong = probability >= .9f || (src > H/1073741824.f && kept >= src*.794328f);
            strongFrames = strong ? std::min(strongFrames+1, 2) : 0;
            bool present = strongFrames == 2 || (quiet <= 30 && (probability >= .2f || strong));
            quiet=present ? 0 : quiet+1;
            // A short vowel can end before the high-confidence gate opens.
            // Require 40 ms of both speaker and separated-energy evidence.
            // This path has its own short release so it cannot latch the
            // lower continuation threshold for a passing background voice.
            bool candidate = probability >= .45f && kept >= H*.01f*.01f &&
                kept >= src*(probability >= .70f ? .20f : .42f);
            candidateFrames = candidate ? std::min(candidateFrames+1, 4) : 0;
            if (candidateFrames == 4) shortHold = Lead + 6;
            float gain = (quiet <= 30+Lead || shortHold > 0) ? 1 : 0;
            if (shortHold > 0) --shortHold;
            for(int j=0;j<H;j++) {
                std::swap(delayed[frame%Lead][j], y[t*H+j]);
                y[t*H+j]*=previousGain+(gain-previousGain)*window[j]*window[j];
            }
            previousGain=gain;
        }
        return [NSData dataWithBytes:y.data() length:y.size()*sizeof(float)];
    }
};
void report(NSError **error, const std::exception &e) {
    if(error) *error=[NSError errorWithDomain:@"HereVoiceLab" code:1 userInfo:@{NSLocalizedDescriptionKey:@(e.what())}];
}
}
@implementation Isolator {
    std::unique_ptr<Engine> _engine;
}
- (instancetype)initWithModels:(NSString *)directory error:(NSError **)error {
    if ((self=[super init])) {
        try { _engine=std::make_unique<Engine>(directory.fileSystemRepresentation); }
        catch(const std::exception &e){ report(error,e); return nil; }
    }
    return self;
}
- (NSData *)enroll:(NSData *)pcm error:(NSError **)error {
    try { return _engine->enroll((const float*)pcm.bytes,(int)(pcm.length/4)); }
    catch(const std::exception &e){ report(error,e); return nil; }
}
- (NSData *)process:(NSData *)pcm profile:(NSData *)profile error:(NSError **)error {
    try {
        if(profile.length!=1024 || pcm.length%640) throw std::runtime_error("Invalid PCM or profile");
        return _engine->process((const float*)pcm.bytes,(int)(pcm.length/640),(const float*)profile.bytes);
    } catch(const std::exception &e){ report(error,e); return nil; }
}
@end
