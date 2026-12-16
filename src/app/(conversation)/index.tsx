import HomeScreen from '../../features/shell/HomeScreen';
import { ConversationSurface } from '../../features/shell/ConversationSurface';

export default function HomeRoute() {
  return <ConversationSurface><HomeScreen /></ConversationSurface>;
}
