import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';

/** Whether somebody types. `page`: another one is looked at anew, as the keyboard of a window can go without a word. */
export function useIsTyping(page: string): boolean {
  const [isTyping, setTyping] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  useEffect(() => setTyping(Keyboard.isVisible()), [page]);
  return isTyping;
}
