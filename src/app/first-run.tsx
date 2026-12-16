import { useApp } from '../features/shell/AppProvider';

export default function FirstRunScreen() {
  return useApp().firstRunScreen;
}
