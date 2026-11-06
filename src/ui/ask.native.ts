// Yes/no questions, notes and option menus with the phone's own sheets.
import { ActionSheetIOS, Alert } from 'react-native';

export function confirm(title: string, message: string, ok: string, destructive = false, cancel = 'Cancel'): Promise<boolean> {
  return new Promise(resolve =>
    Alert.alert(
      title,
      message,
      [
        { text: cancel, style: 'cancel', onPress: () => resolve(false) },
        { text: ok, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}

export function notify(title: string, message?: string) {
  Alert.alert(title, message);
}

/** Shows [options] in an action sheet with a Cancel row; resolves to the chosen index, or -1. */
export function choose(options: string[], destructiveIndex?: number, title?: string): Promise<number> {
  return new Promise(resolve =>
    ActionSheetIOS.showActionSheetWithOptions(
      { options: [...options, 'Cancel'], cancelButtonIndex: options.length, destructiveButtonIndex: destructiveIndex, title },
      i => resolve(i === options.length ? -1 : i),
    ),
  );
}
