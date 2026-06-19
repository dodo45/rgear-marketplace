import { useEffect, useState } from "react";

interface ErrorBannerProps {
  message: string;
  onDismiss: () => void;
}

export function ErrorBanner({ message, onDismiss }: ErrorBannerProps) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    setVisible(true);
    const timer = setTimeout(() => {
      setVisible(false);
      setTimeout(onDismiss, 300);
    }, 5000);
    return () => clearTimeout(timer);
  }, [message, onDismiss]);

  return (
    <div className="toast-container">
      <div className={`toast toast-error ${visible ? 'toast-enter' : 'toast-exit'}`} role="alert">
        <span>{message}</span>
        <button type="button" className="toast-close" onClick={() => { setVisible(false); setTimeout(onDismiss, 300); }} aria-label="Dismiss">
          ×
        </button>
      </div>
    </div>
  );
}
