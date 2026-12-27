// Modified from upstream ZMK Studio by the unofficial plu.nz fork.
import React from 'react';

export interface GenericModalProps {
  onClose?: () => void;
  onMouseDown?: React.MouseEventHandler<HTMLDialogElement>;
  labelledBy?: string;
  className?: string;
  children: React.ReactNode;
}

export const GenericModal = React.forwardRef(({ onClose, onMouseDown, labelledBy, children, className }: GenericModalProps, ref: React.Ref<HTMLDialogElement>) => {
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onMouseDown={onMouseDown}
      aria-labelledby={labelledBy}
      className={`p-5 rounded-lg bg-base-100 text-base-content backdrop:bg-[rgba(0,0,0,0.5)] ${className}`}
    >
      {children}
    </dialog>
  );
});
