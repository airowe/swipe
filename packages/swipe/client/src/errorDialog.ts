type ErrorDialog = {
  showErrorDialog: (info: unknown) => boolean;
};

type ExceptionsManagerLike = {
  handleException: (error: unknown, isFatal?: boolean) => void;
};

type PrivateInterface = {
  ReactFiberErrorDialog?: ErrorDialog;
  ExceptionsManager?: ExceptionsManagerLike;
};

function getPrivateInterface(): PrivateInterface | null {
  try {
    return require('react-native/react-private-interface') as PrivateInterface;
  } catch {
    return null;
  }
}

// RN routes caught render errors to LogBox through the root's onCaughtError
// handler and, for other callers, through ReactFiberErrorDialog. A probe that
// is expected to throw must not take over the screen, so silence both and
// restore the originals once the probe has settled.
export function silenceRenderErrorDialog(): () => void {
  const privateInterface = getPrivateInterface();
  const dialog = privateInterface?.ReactFiberErrorDialog;
  const exceptionsManager = privateInterface?.ExceptionsManager;
  const originalDialog = dialog?.showErrorDialog;
  const originalHandleException = exceptionsManager?.handleException;
  if (dialog && originalDialog) dialog.showErrorDialog = () => false;
  if (exceptionsManager && originalHandleException) {
    exceptionsManager.handleException = () => {};
  }
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    if (dialog && originalDialog) dialog.showErrorDialog = originalDialog;
    if (exceptionsManager && originalHandleException) {
      exceptionsManager.handleException = originalHandleException;
    }
  };
}
