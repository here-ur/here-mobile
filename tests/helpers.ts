import type {Clock} from '../src/features/voice/core/types.ts';
export const drain = async () => { for(let i=0;i<40;i++) await Promise.resolve(); };
export class FakeClock implements Clock {
  time=0; jobs=new Set<{at:number; every:number; fn:()=>void}>();
  now=()=>this.time;
  after(ms:number,fn:()=>void){const job={at:this.time+ms,every:0,fn};this.jobs.add(job);return()=>{this.jobs.delete(job);};}
  every(ms:number,fn:()=>void){const job={at:this.time+ms,every:ms,fn};this.jobs.add(job);return()=>{this.jobs.delete(job);};}
  sleep(ms:number,signal?:AbortSignal){return new Promise<void>((resolve,reject)=>{const cancel=this.after(ms,()=>{signal?.removeEventListener('abort',abort);resolve();});const abort=()=>{cancel();reject(new Error('aborted'));};signal?.addEventListener('abort',abort,{once:true});});}
  async advance(ms:number){this.time+=ms;for(const job of [...this.jobs]){if(job.at>this.time||!this.jobs.has(job))continue;if(job.every)job.at=this.time+job.every;else this.jobs.delete(job);job.fn();}await drain();}
}
