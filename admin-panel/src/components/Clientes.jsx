import { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import { Plus, Pencil, Trash2, Check, MessageCircle, Search, UserPlus } from 'lucide-react';
import NewClientModal from './NewClientModal';
import AjusteVisitasModal from './AjusteVisitasModal';
import InviteClientModal from './InviteClientModal';
import ConfirmDialog from './ConfirmDialog';
import './AppointmentDetail.css';
import './AppointmentList.css';
import './Fidelizacion.css';
import './Clientes.css';

const whatsappLink = (phone) => {
  const digits = (phone || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}` : null;
};

// Texto de la marca de cuenta: "Sin cuenta" o "Con cuenta".
const accountLabel = (client) => {
  if (!client.has_account) return 'Sin cuenta';
  return 'Con cuenta';
};

// Con miles de clientes, dibujar toda la tabla traba el panel: se muestra por páginas.
const PAGE_SIZE = 50;

export default function Clientes() {
  const [clients, setClients] = useState([]);
  const [rewards, setRewards] = useState([]);
  const [loading, setLoading] = useState(true);

  const [adjusting, setAdjusting] = useState(null); // { client, visits } al ajustar sellos
  const [editingClient, setEditingClient] = useState(null); // 'new' | client object | null
  const [clientToDelete, setClientToDelete] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('todos'); // 'todos' | 'sin-cuenta'
  const [page, setPage] = useState(0);
  const [inviting, setInviting] = useState(null); // client | null

  useEffect(() => {
    fetchClients();
    fetchRewards();
  }, []);

  const fetchClients = async () => {
    try {
      const res = await axios.get('/api/clients');
      setClients(res.data);
      setLoading(false);
    } catch (err) {
      console.error('Error fetching clients:', err);
      setLoading(false);
    }
  };

  const fetchRewards = async () => {
    try {
      const res = await axios.get('/api/loyalty-rewards');
      setRewards(res.data);
    } catch (err) {
      console.error('Error fetching loyalty rewards:', err);
    }
  };

  // Los sellos ya no suman visitas con un clic: las visitas se suman solas al
  // cobrar la cita. El sello abre un ajuste manual que pide el motivo.
  const handleSelectVisit = (client, stampNumber) => {
    const visits = stampNumber === 10 ? 0 : stampNumber;
    if (visits === client.visits) return;
    setAdjusting({ client, visits });
  };

  const handleAdjusted = (updatedClient) => {
    setClients(prev => prev.map(c => c.id === updatedClient.id ? updatedClient : c));
    setAdjusting(null);
  };

  const confirmDeleteClient = async () => {
    try {
      await axios.delete(`/api/clients/${clientToDelete.id}`);
      setClients(prev => prev.filter(c => c.id !== clientToDelete.id));
      setClientToDelete(null);
      setDeleteError(null);
    } catch (err) {
      console.error('Error deleting client:', err);
      setDeleteError(err.response?.data?.error || 'Error al eliminar el cliente');
    }
  };

  const isBirthdayToday = (birthday) => {
    if (!birthday) return false;
    const today = new Date();
    const todayMD = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    return birthday.slice(5) === todayMD;
  };

  const sinCuentaCount = useMemo(
    () => clients.filter(c => !c.has_account).length,
    [clients]
  );

  // Buscar o filtrar vuelve a la primera página.
  useEffect(() => { setPage(0); }, [search, filter]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter(c => {
      if (filter === 'sin-cuenta' && c.has_account) return false;
      if (!q) return true;
      return (c.name || '').toLowerCase().includes(q) ||
        (c.phone_number || c.family_holder_phone || '').toLowerCase().includes(q) ||
        (c.family_holder_name || '').toLowerCase().includes(q);
    });
  }, [clients, search, filter]);

  const getProgress = (client) => {
    const sorted = [...rewards].sort((a, b) => a.visits_required - b.visits_required);
    const next = sorted.find(r => client.visits < r.visits_required);
    if (!next) {
      return sorted.length ? 'Todos los hitos desbloqueados' : 'Sin hitos configurados';
    }
    return `${client.visits} / ${next.visits_required} para "${next.reward_description}"`;
  };

  const pages = Math.max(1, Math.ceil(filteredClients.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const pageClients = filteredClients.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  return (
    <>
      <section className="panel-section">
        <div className="section-header">
          <h2>Clientes</h2>
          <div className="clientes-header-actions">
            <div className="clientes-search">
              <Search size={16} />
              <input
                type="text"
                placeholder="Buscar por nombre o teléfono..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            <button className="btn-primary" onClick={() => setEditingClient('new')}>
              <Plus size={15} /> Registrar cliente
            </button>
          </div>
        </div>

        {!loading && clients.length > 0 && (
          <>
            <div className="clientes-filters" role="group" aria-label="Filtrar clientes">
              <button
                type="button"
                className="clientes-filter"
                aria-pressed={filter === 'todos'}
                onClick={() => setFilter('todos')}
              >
                Todos ({clients.length})
              </button>
              <button
                type="button"
                className="clientes-filter"
                aria-pressed={filter === 'sin-cuenta'}
                onClick={() => setFilter('sin-cuenta')}
              >
                Sin cuenta ({sinCuentaCount})
              </button>
            </div>
            <p className="clientes-counter">
              {sinCuentaCount === 0
                ? 'Todos los clientes ya tienen cuenta.'
                : `${sinCuentaCount} de ${clients.length} clientes todavía no tienen cuenta.`}
            </p>
          </>
        )}

        {loading ? (
          <div className="loading">Cargando clientes...</div>
        ) : clients.length === 0 ? (
          <div className="empty-state">
            <p>Todavía no hay clientes registrados</p>
          </div>
        ) : filteredClients.length === 0 ? (
          <div className="empty-state">
            <p>
              {search.trim()
                ? `No encontramos clientes que coincidan con "${search}"`
                : 'No hay clientes en este filtro'}
            </p>
          </div>
        ) : (
          <div className="clients-list">
            <table className="clients-table">
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Teléfono</th>
                  <th>Cuenta</th>
                  <th>Cumpleaños</th>
                  <th>Visitas</th>
                  <th>Progreso</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {pageClients.map(client => {
                  const wa = whatsappLink(client.phone_number);
                  return (
                    <tr key={client.id}>
                      <td className="client-name">
                        {client.name || 'Sin nombre'}
                        {client.family_holder_name && <span className="family-note">Familiar de {client.family_holder_name}</span>}
                        {isBirthdayToday(client.birthday) && <span title="¡Cumpleaños hoy!"> 🎂</span>}
                      </td>
                      <td className="phone">{client.phone_number || client.family_holder_phone || '—'}</td>
                      <td>
                        <span className={`account-badge ${client.has_account ? 'is-with' : 'is-without'}`}>
                          {accountLabel(client)}
                        </span>
                      </td>
                      <td>{client.birthday || '—'}</td>
                      <td>
                        <div className="visit-stamps">
                          {Array.from({ length: 10 }).map((_, i) => {
                            const n = i + 1;
                            const filled = n <= client.visits;
                            return (
                              <button
                                key={n}
                                type="button"
                                className={`visit-stamp ${filled ? 'filled' : ''}`}
                                title={n === 10 ? 'Marcar la 10ma visita y reiniciar tarjeta' : `Marcar hasta la visita ${n}`}
                                onClick={() => handleSelectVisit(client, n)}
                              >
                                {filled ? <Check size={12} /> : n}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                      <td>{getProgress(client)}</td>
                      <td className="actions">
                        {!client.has_account && client.phone_number && (
                          <button
                            type="button"
                            className="btn-invite"
                            onClick={() => setInviting(client)}
                            title="Invitar a crear su cuenta"
                          >
                            <UserPlus size={16} /> Invitar
                          </button>
                        )}
                        {wa && (
                          <a
                            className="btn-edit btn-whatsapp"
                            href={wa}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Escribir por WhatsApp"
                          >
                            <MessageCircle size={16} />
                          </a>
                        )}
                        <button className="btn-edit" onClick={() => setEditingClient(client)} title="Editar">
                          <Pencil size={16} />
                        </button>
                        <button className="btn-edit" onClick={() => { setDeleteError(null); setClientToDelete(client); }} title="Eliminar">
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!loading && filteredClients.length > PAGE_SIZE && (
          <div className="clients-pager">
            <button type="button" onClick={() => setPage(current - 1)} disabled={current === 0}>Anterior</button>
            <span>{current * PAGE_SIZE + 1}–{Math.min((current + 1) * PAGE_SIZE, filteredClients.length)} de {filteredClients.length}</span>
            <button type="button" onClick={() => setPage(current + 1)} disabled={current >= pages - 1}>Siguiente</button>
          </div>
        )}
      </section>

      {inviting && (
        <InviteClientModal
          client={inviting}
          onClose={() => setInviting(null)}
        />
      )}

      {adjusting && (
        <AjusteVisitasModal
          client={adjusting.client}
          nuevasVisitas={adjusting.visits}
          onClose={() => setAdjusting(null)}
          onSaved={handleAdjusted}
        />
      )}

      {/* Al cerrar se recarga la lista: reiniciar la contraseña puede darle cuenta a una ficha. */}
      {editingClient !== null && (
        <NewClientModal
          client={editingClient === 'new' ? null : editingClient}
          onClose={() => { setEditingClient(null); fetchClients(); }}
          onCreated={(client) => {
            setClients(prev => {
              const exists = prev.some(c => c.id === client.id);
              return exists ? prev.map(c => c.id === client.id ? client : c) : [...prev, client];
            });
            setEditingClient(null);
          }}
        />
      )}

      {clientToDelete && (
        <ConfirmDialog
          title="Eliminar cliente"
          message={deleteError || `¿Eliminar a "${clientToDelete.name || clientToDelete.phone_number}" de clientes?`}
          confirmLabel={deleteError ? 'Entendido' : 'Eliminar'}
          cancelLabel="Cancelar"
          danger={!deleteError}
          onConfirm={deleteError ? () => { setClientToDelete(null); setDeleteError(null); } : confirmDeleteClient}
          onCancel={() => { setClientToDelete(null); setDeleteError(null); }}
        />
      )}
    </>
  );
}
