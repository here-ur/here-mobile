import VoiceScreen from '../../features/voice/VoiceScreen';
import { ConversationSurface } from '../../features/shell/ConversationSurface';

export default function VoiceRoute() {
  return <ConversationSurface><VoiceScreen /></ConversationSurface>;
}
