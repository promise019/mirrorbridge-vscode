// ============================================================================
// MirrorBridge — Emergency Stop Component
// ============================================================================
// Floating emergency stop button, always visible, always accessible.
// Immediately halts all streaming, input injection, and bridge processes.
// ============================================================================

import React, { useState, useCallback } from 'react';

interface EmergencyStopProps {
  onStop: () => void;
}

export const EmergencyStop: React.FC<EmergencyStopProps> = ({ onStop }) => {
  const [confirmed, setConfirmed] = useState(false);

  const handleClick = useCallback(() => {
    if (confirmed) {
      onStop();
      setConfirmed(false);
    } else {
      setConfirmed(true);
      // Reset confirmation after 3 seconds
      setTimeout(() => setConfirmed(false), 3000);
    }
  }, [confirmed, onStop]);

  return (
    <div className="emergency-stop">
      <button
        className="emergency-stop__btn"
        onClick={handleClick}
        data-tooltip={confirmed ? '⚠️ Click again to confirm' : 'Emergency Stop'}
        style={{
          background: confirmed ? '#7d1a1a' : undefined,
          borderColor: confirmed ? 'var(--mb-danger)' : undefined,
          animation: confirmed ? 'pulse-glow 0.5s ease-in-out infinite' : undefined,
        }}
        id="btn-emergency-stop"
        aria-label="Emergency Stop"
      >
        {confirmed ? '⚠️' : '⏹'}
      </button>
    </div>
  );
};
