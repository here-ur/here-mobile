import ChatScreen from '../../features/chat/ChatScreen';
import { ConversationSurface } from '../../features/shell/ConversationSurface';

export default function ChatRoute() {
  return <ConversationSurface><ChatScreen /></ConversationSurface>;
}
