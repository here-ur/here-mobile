import { RTCPeerConnection, RTCSessionDescription, mediaDevices, type MediaStream, type MediaStreamTrack } from 'react-native-webrtc';
import type RTCRtpSender from 'react-native-webrtc/lib/typescript/RTCRtpSender';
import type RTCDataChannel from 'react-native-webrtc/lib/typescript/RTCDataChannel';
import { checkAbort, type Clock, type Event, type Transport } from '../core/types';
import { nativeHost } from './host';

export class WebRTCTransport implements Transport {
  private clock: Clock; private handlers: {event(event: Event): void; failed(reason: string): void};
  private peer: RTCPeerConnection; private channel: RTCDataChannel;
  private sender?: RTCRtpSender;
  private input?: MediaStream; private output?: MediaStreamTrack; private closed = false; private gated = false;
  constructor(clock: Clock, handlers: {event(event: Event): void; failed(reason: string): void}) {
    this.clock = clock; this.handlers = handlers;
    this.peer = new RTCPeerConnection({iceServers: []});
    this.channel = this.peer.createDataChannel('oai-events');
    this.channel.addEventListener('message', event => {
      if (this.closed || typeof event.data !== 'string' || event.data.length > 256_000) return;
      try { const value = JSON.parse(event.data); if (value && typeof value === 'object') handlers.event(value); } catch { }
    });
    this.channel.addEventListener('close', () => { if (!this.closed) handlers.failed('음성 연결이 종료됐어요.'); });
    this.peer.addEventListener('track', event => { if (this.closed || !event.track) return; this.output = event.track; nativeHost.setOutputTrack(event.track._peerConnectionId, event.track.id); this.gate(this.gated); });
    this.peer.addEventListener('iceconnectionstatechange', () => { if (!this.closed && this.peer.iceConnectionState === 'failed') handlers.failed('네트워크 연결이 끊겼어요.'); });
  }
  async prepareOffer(signal: AbortSignal) {
    this.sender = this.peer.addTransceiver('audio', {direction: 'sendrecv'}).sender;
    const offer = await this.peer.createOffer({offerToReceiveAudio: true}); checkAbort(signal);
    await this.peer.setLocalDescription(offer); checkAbort(signal);
    if (this.peer.iceGatheringState !== 'complete') {
      await new Promise<void>(resolve => {
        const cancelTimeout = this.clock.after(5000, finish);
        const onChange = () => { if (this.peer.iceGatheringState === 'complete') finish(); };
        const peer = this.peer;
        function finish() {
          cancelTimeout();
          signal.removeEventListener('abort', finish);
          peer.removeEventListener('icegatheringstatechange', onChange);
          resolve();
        }
        signal.addEventListener('abort', finish, {once: true});
        peer.addEventListener('icegatheringstatechange', onChange);
      });
    }
    checkAbort(signal);
    const sdp = this.peer.localDescription?.sdp;
    if (!sdp) throw new Error('음성 연결 정보를 만들지 못했어요.');
    return sdp;
  }
  async attachMicrophone(signal: AbortSignal) {
    const input = await mediaDevices.getUserMedia({audio: true, video: false});
    if (this.closed || signal.aborted) { input.getTracks().forEach(t => t.stop()); input.release(); checkAbort(signal); throw new Error('연결이 취소됐어요.'); }
    this.input = input;
    const [track] = input.getAudioTracks();
    if (!track || !this.sender) throw new Error('마이크를 연결하지 못했어요.');
    track.enabled = false;
    nativeHost.setInputTracks([track.id], this.peer._pcId);
    await this.sender.replaceTrack(track); checkAbort(signal);
    if (this.sender.track?.id !== track.id) throw new Error('마이크를 연결하지 못했어요.');
  }
  async answer(sdp: string) { if (!this.closed) await this.peer.setRemoteDescription(new RTCSessionDescription({type: 'answer', sdp})); }
  send(event: Event) { if (this.closed || this.channel.readyState !== 'open') return false; try { this.channel.send(JSON.stringify(event)); return true; } catch { return false; } }
  mute(value: boolean) { this.input?.getAudioTracks().forEach(track => { track.enabled = !value && !this.closed; }); }
  gate(value: boolean) { this.gated = value; this.output?._setVolume(value || this.closed ? 0 : 1); }
  async levels() {
    const stats = await this.peer.getStats(); let input = 0, output = 0;
    stats.forEach((stat: {audioLevel?: number; type?: string}) => { const level = typeof stat.audioLevel === 'number' ? stat.audioLevel : 0; if (stat.type === 'media-source') input = Math.max(input, level); if (stat.type === 'inbound-rtp') output = Math.max(output, level); });
    return {input, output};
  }
  close() {
    if (this.closed) return; this.closed = true; this.gate(true);
    this.input?.getTracks().forEach(track => track.stop()); this.input?.release(); this.input = undefined;
    this.channel.close(); this.peer.close();
  }
}
