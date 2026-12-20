import { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import { X, ShoppingCart, Plus, Search, User } from 'lucide-react';
import { API_BASE_URL } from '../config.js';
import NewClientModal from './NewClientModal';
import './AppointmentDetail.css';
import './AppointmentList.css';
import './LargeModal.css';
import './WalkInAppointment.css';
import './Inventario.css';
import './Vender.css';

const emptySale = { barber_id: '', quantity: '1', commission_percent: '' };

const productImage = (imageUrl) => imageUrl ? `${API_BASE_URL}${imageUrl}` : null;

const AVATAR_COLORS = ['#4f7cff', '#8b5cf6', '#f97316', '#22c55e', '#ec4899', '#14b8a6', '#eab308'];

const initialsFor = (name) => {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return parts.slice(0, 2).map(p => p[0].toUpperCase()).join('');
};

const avatarColorFor = (id) => AVATAR_COLORS[id % AVATAR_COLORS.length];

export default function Vender() {
  const [items, setItems] = useState([]);
  const [barbers, setBarbers] = useState([]);
  const [clients, setClients] = useState([]);
  const [sales, setSales] = useState([]);
  const [loading, setLoading] = useState(true);

  const [saleItem, setSaleItem] = useState(null);
  const [sale, setSale] = useState(emptySale);
  const [saleError, setSaleError] = useState(null);
  const [savingSale, setSavingSale] = useState(false);

  const [clientSearch, setClientSearch] = useState('');
  const [selectedClient, setSelectedClient] = useState(null);
  const [clientMode, setClientMode] = useState(null); // null | 'client' | 'anonymous'
  const [showNewClientModal, setShowNewClientModal] = useState(false);

  useEffect(() => {
    fetchItems();
    fetchBarbers();
    fetchClients();
    fetchSales();
  }, []);

  const fetchItems = async () => {
    try {
      const res = await axios.get('/api/inventory');
      setItems(res.data);
      setLoading(false);
    } catch (err) {
      console.error('Error fetching inventory:', err);
      setLoading(false);
    }
  };

  const fetchBarbers = async () => {
    try {
      const res = await axios.get('/api/barbers');
      setBarbers(res.data.filter(b => b.is_active));
    } catch (err) {
      console.error('Error fetching barbers:', err);
    }
  };

  const fetchClients = async () => {
    try {
      const res = await axios.get('/api/clients');
      setClients(res.data);
    } catch (err) {
      console.error('Error fetching clients:', err);
    }
  };

  const fetchSales = async () => {
    try {
      const res = await axios.get('/api/product-sales');
      setSales(res.data);
    } catch (err) {
      console.error('Error fetching product sales:', err);
    }
  };

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return [];
    return clients
      .filter(c => (c.name || '').toLowerCase().includes(q) || (c.phone_number || '').includes(q))
      .slice(0, 30);
  }, [clients, clientSearch]);

  const openSale = (item) => {
    if (item.current_stock <= 0) return;
    setSaleItem(item);
    setSale({ ...emptySale, barber_id: barbers[0]?.id || '' });
    setSaleError(null);
    setClientSearch('');
    setSelectedClient(null);
    setClientMode(null);
  };

  const closeSale = () => setSaleItem(null);

  const chooseClient = (client) => {
    setSelectedClient(client);
    setClientMode('client');
  };

  const chooseAnonymous = () => {
    setSelectedClient(null);
    setClientMode('anonymous');
  };

  const changeClient = () => {
    setSelectedClient(null);
    setClientMode(null);
    setClientSearch('');
  };

  const handleSaleChange = (e) => {
    const { name, value } = e.target;
    setSale(prev => ({ ...prev, [name]: value }));
  };

  const handleSaleSubmit = async (e) => {
    e.preventDefault();
    setSavingSale(true);
    setSaleError(null);

    try {
      await axios.post('/api/product-sales', {
        inventory_item_id: saleItem.id,
        barber_id: sale.barber_id,
        quantity: parseFloat(sale.quantity),
        client_id: selectedClient ? selectedClient.id : null,
        commission_percent: parseFloat(sale.commission_percent) || 0
      });
      await Promise.all([fetchItems(), fetchSales()]);
      closeSale();
    } catch (err) {
      console.error('Error registering product sale:', err);
      setSaleError(err.response?.data?.error || 'Error al registrar la venta');
    } finally {
      setSavingSale(false);
    }
  };

  const saleQuantity = parseFloat(sale.quantity) || 0;
  const saleTotal = saleItem ? saleItem.sale_price * saleQuantity : 0;
  const commissionPercent = parseFloat(sale.commission_percent) || 0;
  const saleCommission = saleTotal * (commissionPercent / 100);

  return (
    <>
      <section className="panel-section">
        <div className="section-header">
          <h2>Vender</h2>
        </div>

        {loading ? (
          <div className="loading">Cargando productos...</div>
        ) : items.length === 0 ? (
          <div className="empty-state">
            <p>No hay productos cargados todavía</p>
          </div>
        ) : (
          <div className="sell-grid">
            {items.map(item => (
              <button
                type="button"
                key={item.id}
                className="sell-card"
                onClick={() => openSale(item)}
                disabled={item.current_stock <= 0}
              >
                {productImage(item.image_url) ? (
                  <img src={productImage(item.image_url)} alt={item.name} className="sell-card-img" />
                ) : (
                  <div className="sell-card-img sell-card-img-empty">
                    <ShoppingCart size={26} />
                  </div>
                )}
                <div className="sell-card-info">
                  <span className="sell-card-name">{item.name}</span>
                  <span className="sell-card-price">S/ {item.sale_price}</span>
                  <span className={`sell-card-stock ${item.current_stock <= 0 ? 'out' : ''}`}>
                    {item.current_stock <= 0 ? 'Sin stock' : `${item.current_stock} unidades`}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="panel-section">
        <div className="section-header">
          <h2>Ventas recientes</h2>
        </div>

        {sales.length === 0 ? (
          <div className="empty-state">
            <p>Todavía no hay ventas de productos</p>
          </div>
        ) : (
          <div className="inventory-list">
            <table className="inventory-table">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Cliente</th>
                  <th>Barbero</th>
                  <th>Unidades</th>
                  <th>Total</th>
                  <th>Comisión</th>
                  <th>Fecha</th>
                </tr>
              </thead>
              <tbody>
                {sales.map(s => (
                  <tr key={s.id}>
                    <td className="client-name">{s.item_name}</td>
                    <td>{s.client_name || 'Cliente de paso'}</td>
                    <td className="barber">{s.barber_name}</td>
                    <td className="value-num">{s.quantity}</td>
                    <td className="price">S/ {s.total_amount}</td>
                    <td className="price">S/ {s.total_commission.toFixed(2)} ({s.commission_percent}%)</td>
                    <td className="date">{s.sale_date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {saleItem && (
        <div className="modal-overlay" onClick={closeSale}>
          <div className="wiz-modal" onClick={e => e.stopPropagation()}>
            <div className="wiz-header">
              <h2>Vender — {saleItem.name}</h2>
              <button className="btn-close" onClick={closeSale}><X size={18} /></button>
            </div>

            <form onSubmit={handleSaleSubmit} className="wiz-body">
              <div className="form-group">
                <label>Cliente</label>

                {clientMode === null && (
                  <>
                    <div className="wiz-search-row">
                      <div className="wiz-search-input">
                        <Search size={16} />
                        <input
                          placeholder="Busca por nombre o teléfono..."
                          value={clientSearch}
                          onChange={e => setClientSearch(e.target.value)}
                        />
                      </div>
                      <button type="button" className="btn-primary" onClick={() => setShowNewClientModal(true)}>
                        <Plus size={15} /> Nuevo
                      </button>
                    </div>

                    {clientSearch.trim() && (
                      <div className="wiz-client-list">
                        {filteredClients.length === 0 ? (
                          <p className="wiz-empty-hint">No encontramos clientes con ese nombre o teléfono.</p>
                        ) : filteredClients.map(c => (
                          <button type="button" key={c.id} className="wiz-client-row" onClick={() => chooseClient(c)}>
                            <span className="wiz-avatar" style={{ background: avatarColorFor(c.id) }}>{initialsFor(c.name)}</span>
                            <span className="wiz-client-info">
                              <span className="wiz-client-name">{c.name || 'Sin nombre'}</span>
                              <span className="wiz-client-phone">{c.phone_number}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    <button type="button" className="wiz-anon-btn" onClick={chooseAnonymous}>
                      <User size={15} /> Cliente de paso (sin cliente)
                    </button>
                  </>
                )}

                {clientMode === 'client' && selectedClient && (
                  <div className="wiz-client-row wiz-client-row-selected">
                    <span className="wiz-avatar" style={{ background: avatarColorFor(selectedClient.id) }}>
                      {initialsFor(selectedClient.name)}
                    </span>
                    <span className="wiz-client-info">
                      <span className="wiz-client-name">{selectedClient.name || 'Sin nombre'}</span>
                      <span className="wiz-client-phone">{selectedClient.phone_number}</span>
                    </span>
                    <button type="button" className="btn-cancel" onClick={changeClient}>Cambiar</button>
                  </div>
                )}

                {clientMode === 'anonymous' && (
                  <div className="wiz-client-row wiz-client-row-selected">
                    <span className="wiz-client-info">
                      <span className="wiz-client-name">Cliente de paso</span>
                    </span>
                    <button type="button" className="btn-cancel" onClick={changeClient}>Cambiar</button>
                  </div>
                )}
              </div>

              <div className="form-group">
                <label htmlFor="sale-barber">Barbero que vendió</label>
                <select id="sale-barber" name="barber_id" value={sale.barber_id} onChange={handleSaleChange} required>
                  {barbers.map(b => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="sale-quantity">Unidades</label>
                  <input
                    id="sale-quantity"
                    name="quantity"
                    type="number"
                    step="1"
                    min="1"
                    max={saleItem.current_stock}
                    value={sale.quantity}
                    onChange={handleSaleChange}
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="sale-commission">Comisión del barbero (%)</label>
                  <input
                    id="sale-commission"
                    name="commission_percent"
                    type="number"
                    step="1"
                    min="0"
                    max="100"
                    placeholder="0"
                    value={sale.commission_percent}
                    onChange={handleSaleChange}
                  />
                </div>
              </div>

              <div className="price-info">
                <strong>Total:</strong> S/ {saleTotal.toFixed(2)} &nbsp;·&nbsp;
                <strong> El barbero se lleva:</strong> S/ {saleCommission.toFixed(2)}
              </div>

              {saleError && <div className="error-message">{saleError}</div>}

              <div className="wiz-footer">
                <div className="wiz-actions">
                  <button type="button" className="btn-cancel" onClick={closeSale}>Cancelar</button>
                  <button type="submit" className="btn-save" disabled={savingSale || !clientMode}>
                    {savingSale ? 'Vendiendo...' : 'Confirmar venta'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {showNewClientModal && (
        <NewClientModal
          onClose={() => setShowNewClientModal(false)}
          onCreated={(client) => {
            setClients(prev => [...prev, client]);
            setShowNewClientModal(false);
            chooseClient(client);
          }}
        />
      )}
    </>
  );
}
