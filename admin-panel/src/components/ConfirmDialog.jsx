import './ConfirmDialog.css';

export default function ConfirmDialog({ title, message, confirmLabel = 'Aceptar', cancelLabel = 'Cancelar', danger, onConfirm, onCancel }) {
  return (
    <div className="confirm-overlay" onClick={onCancel}>
      <div className="confirm-box" onClick={e => e.stopPropagation()}>
        {title && <h3 className="confirm-title">{title}</h3>}
        <p className="confirm-message">{message}</p>
        <div className="confirm-actions">
          <button type="button" className="btn-cancel" onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className={danger ? 'btn-delete' : 'btn-save'} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
