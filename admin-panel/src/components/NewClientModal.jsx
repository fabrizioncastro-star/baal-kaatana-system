import { useState } from 'react';
import axios from 'axios';
import { X } from 'lucide-react';
import PhoneInput, { splitPhone, joinPhone } from './PhoneInput';
import ActivationShare from './ActivationShare';
import { FAMILY_ENABLED } from '../config';
import './AppointmentDetail.css';
import './LargeModal.css';
import './PhoneInput.css';
import './NewClientModal.css';

const emptyNewForm = { name: '', last_name: '', email: '', birthday: '' };

// Modal de registro/edición de cliente, usado desde Fidelización, Clientes y
// el asistente de "Crear reserva" (vía su botón "+ Nuevo"). Es la única
// forma de dar de alta o editar un cliente: no hay un formulario paralelo
// en ningún otro lado, para no duplicar la lógica. Comparte el mismo molde
// de modal grande (LargeModal.css) que "Crear reserva", porque son partes
// del mismo flujo conectado. Si se pasa `client`, edita en vez de crear.
// El alta pide los mismos datos que el registro de la web y, al terminar,
// muestra el enlace para que el cliente cree su contraseña (sin contraseña aquí).
export default function NewClientModal({ client, onClose, onCreated }) {
  const isEdit = Boolean(client);
  const [clientForm, setClientForm] = useState(client ? {
    name: client.name || '',
    email: client.email || '',
    birthday: client.birthday || ''
  } : emptyNewForm);
  const initialPhone = splitPhone(client?.phone_number);
  const [phoneCode, setPhoneCode] = useState(initialPhone.code);
  const [phoneNumber, setPhoneNumber] = useState(initialPhone.number);
  const [clientError, setClientError] = useState(null);
  const [savingClient, setSavingClient] = useState(false);
  // Cuenta familiar: celular del titular (vacío = no es familiar de nadie).
  const [holderPhone, setHolderPhone] = useState(client?.family_holder_phone || '');
  // Alta terminada: el cliente nuevo y su enlace de activación, hasta que el admin pulse "Listo".
  const [created, setCreated] = useState(null);
  // Enlace para que el cliente cambie su contraseña o su celular.
  const [accountLink, setAccountLink] = useState(null); // null | { type, url, expires_at }
  const [linking, setLinking] = useState(false);

  const handleClientChange = (e) => {
    const { name, value } = e.target;
    setClientForm(prev => ({ ...prev, [name]: value }));
  };

  const createAccountLink = async (type) => {
    setLinking(true);
    setClientError(null);
    try {
      const res = await axios.post(`/api/clients/${client.id}/account-link`, { type });
      setAccountLink(res.data);
    } catch (err) {
      console.error('Error creating account link:', err);
      setClientError(err.response?.data?.error || 'No pudimos crear el enlace');
    } finally {
      setLinking(false);
    }
  };

  const accountMessage = () => {
    const firstName = (client.name || '').trim().split(/\s+/)[0];
    const what = accountLink.type === 'celular' ? 'tu número de celular' : 'tu contraseña';
    return `Hola ${firstName}, con este enlace puedes cambiar ${what} en Baal Kaatana (vence en 24 horas): ${accountLink.url}`;
  };

  const handleClientSubmit = async (e) => {
    e.preventDefault();
    setSavingClient(true);
    setClientError(null);

    try {
      const phone_number = joinPhone(phoneCode, phoneNumber);
      if (isEdit) {
        const payload = {
          name: clientForm.name || null,
          phone_number,
          email: clientForm.email || null,
          birthday: clientForm.birthday || null
        };
        // Un familiar sin celular se guarda así; el titular solo se envía si cambió.
        if (!phoneNumber.trim()) payload.phone_number = '';
        if (holderPhone !== (client.family_holder_phone || '')) payload.family_holder_phone = holderPhone;
        const res = await axios.put(`/api/clients/${client.id}`, payload);
        onCreated(res.data);
      } else {
        const payload = {
          name: clientForm.name,
          last_name: clientForm.last_name,
          phone_number,
          email: clientForm.email || null,
          birthday: clientForm.birthday || null
        };
        const res = await axios.post('/api/clients', payload);
        // Se muestra el enlace antes de elegir al cliente; "Listo" lo entrega al modal de origen.
        setCreated(res.data);
      }
    } catch (err) {
      console.error('Error saving client:', err);
      setClientError(err.response?.data?.error || 'Error al guardar el cliente');
    } finally {
      setSavingClient(false);
    }
  };

  const title = isEdit ? 'Editar cliente' : (created ? 'Cliente registrado' : 'Registrar cliente');

  return (
    <div className="modal-overlay" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="wiz-modal wiz-modal-narrow" onClick={e => e.stopPropagation()}>
        <header className="wiz-header">
          <h2>{title}</h2>
          <button className="btn-close" onClick={onClose}><X size={18} /></button>
        </header>

        {created ? (
          <>
            <p className="wiz-subtitle">{created.name || 'El cliente'} ya tiene su ficha. Envíale el enlace para que cree su contraseña.</p>
            <div className="wiz-body">
              {created.activation && <ActivationShare client={created} activation={created.activation} />}
            </div>
            <footer className="wiz-footer">
              <div className="wiz-actions">
                <button type="button" className="btn-save" onClick={() => onCreated(created)}>Listo</button>
              </div>
            </footer>
          </>
        ) : (
          <>
            <p className="wiz-subtitle">{isEdit ? 'Datos de contacto para futuras reservas.' : 'Datos para crear la ficha. El cliente crea su contraseña con el enlace.'}</p>

            <div className="wiz-body">
              <form id="new-client-form" onSubmit={handleClientSubmit} className="appointment-form">
                <div className="form-group">
                  <label htmlFor="client_phone_number">Celular</label>
                  <PhoneInput
                    id="client_phone_number"
                    code={phoneCode}
                    number={phoneNumber}
                    onCodeChange={setPhoneCode}
                    onNumberChange={setPhoneNumber}
                    autoFocus
                    required={!client?.no_phone}
                  />
                </div>
                {FAMILY_ENABLED && isEdit && (
                  <div className="form-group">
                    <label htmlFor="client_holder_phone">Familiar de (celular del titular, opcional)</label>
                    <input id="client_holder_phone" type="tel" value={holderPhone} onChange={e => setHolderPhone(e.target.value)} placeholder="Ej: 987654321" />
                  </div>
                )}

                {isEdit ? (
                  <div className="form-group">
                    <label htmlFor="client_name">Nombre</label>
                    <input id="client_name" name="name" value={clientForm.name} onChange={handleClientChange} required />
                  </div>
                ) : (
                  <div className="form-row">
                    <div className="form-group">
                      <label htmlFor="client_name">Nombre</label>
                      <input id="client_name" name="name" value={clientForm.name} onChange={handleClientChange} required />
                    </div>
                    <div className="form-group">
                      <label htmlFor="client_last_name">Apellido</label>
                      <input id="client_last_name" name="last_name" value={clientForm.last_name} onChange={handleClientChange} required />
                    </div>
                  </div>
                )}

                {isEdit && (
                  <div className="form-row">
                    <div className="form-group">
                      <label htmlFor="client_birthday">Fecha de nacimiento</label>
                      <input id="client_birthday" name="birthday" type="date" value={clientForm.birthday} onChange={handleClientChange} required />
                    </div>
                  </div>
                )}

                {!isEdit && (
                  <div className="form-group">
                    <label htmlFor="client_birthday">Fecha de nacimiento (opcional)</label>
                    <input id="client_birthday" name="birthday" type="date" value={clientForm.birthday} onChange={handleClientChange} />
                  </div>
                )}

                <div className="form-group">
                  <label htmlFor="client_email">Correo (opcional)</label>
                  <input id="client_email" name="email" type="email" value={clientForm.email} onChange={handleClientChange} />
                </div>
              </form>

              {isEdit && client.has_account && (
                <div className="client-password-box">
                  <strong>Acceso del cliente</strong>
                  <p className="client-password-help">Cuando te escriba, envíale un enlace para que lo cambie. Vence en 24 horas y sirve una sola vez.</p>
                  <div className="client-access-actions">
                    <button type="button" className="btn-cancel" onClick={() => createAccountLink('clave')} disabled={linking}>Cambiar contraseña</button>
                    <button type="button" className="btn-cancel" onClick={() => createAccountLink('celular')} disabled={linking}>Cambiar celular</button>
                  </div>
                  {accountLink && (
                    <ActivationShare key={accountLink.url} client={client} activation={accountLink} message={accountMessage()} chooseChat={accountLink.type === 'celular'} />
                  )}
                </div>
              )}
            </div>

            {clientError && <div className="error-message wiz-error">{clientError}</div>}

            <footer className="wiz-footer">
              <div className="wiz-actions">
                <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
                <button type="submit" form="new-client-form" className="btn-save" disabled={savingClient}>
                  {savingClient ? 'Guardando...' : (isEdit ? 'Guardar' : 'Registrar cliente')}
                </button>
              </div>
            </footer>
          </>
        )}
      </div>

    </div>
  );
}
