import { useState, useEffect } from 'react';
import axios from 'axios';
import { Plus, Pencil, Trash2, X, ArrowDownCircle, ArrowUpCircle, ImagePlus } from 'lucide-react';
import { API_BASE_URL } from '../config.js';
import ConfirmDialog from './ConfirmDialog';
import './AppointmentDetail.css';
import './AppointmentList.css';
import './Inventario.css';

const emptyForm = { name: '', current_stock: '0', sale_price: '0', barber_commission: '0', image_url: '' };
const emptyMovement = { type: 'in', quantity: '', note: '' };

const productImage = (imageUrl) => imageUrl ? `${API_BASE_URL}${imageUrl}` : null;

export default function Inventario() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // 'new' | item id | null
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [movementItem, setMovementItem] = useState(null);
  const [movement, setMovement] = useState(emptyMovement);
  const [movementError, setMovementError] = useState(null);
  const [itemToDelete, setItemToDelete] = useState(null);

  useEffect(() => {
    fetchItems();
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

  const openNew = () => {
    setForm(emptyForm);
    setError(null);
    setEditing('new');
  };

  const openEdit = (item) => {
    setForm({
      name: item.name,
      current_stock: item.current_stock,
      sale_price: item.sale_price,
      barber_commission: item.barber_commission,
      image_url: item.image_url || ''
    });
    setError(null);
    setEditing(item.id);
  };

  const closeModal = () => setEditing(null);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const handlePhotoChange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setUploading(true);
    setError(null);
    try {
      const data = new FormData();
      data.append('image', file);
      const res = await axios.post('/api/inventory/upload-image', data, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      setForm(prev => ({ ...prev, image_url: res.data.image_url }));
    } catch (err) {
      console.error('Error uploading image:', err);
      setError(err.response?.data?.error || 'Error al subir la foto');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const payload = {
        name: form.name,
        current_stock: parseFloat(form.current_stock) || 0,
        sale_price: parseFloat(form.sale_price) || 0,
        barber_commission: parseFloat(form.barber_commission) || 0,
        image_url: form.image_url || null
      };

      if (editing === 'new') {
        await axios.post('/api/inventory', payload);
      } else {
        await axios.put(`/api/inventory/${editing}`, payload);
      }

      await fetchItems();
      closeModal();
    } catch (err) {
      console.error('Error saving inventory item:', err);
      setError(err.response?.data?.error || 'Error al guardar el producto');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item) => {
    try {
      await axios.delete(`/api/inventory/${item.id}`);
      await fetchItems();
    } catch (err) {
      console.error('Error deleting inventory item:', err);
    }
  };

  const openMovement = (item, type) => {
    setMovementItem(item);
    setMovement({ ...emptyMovement, type });
    setMovementError(null);
  };

  const closeMovement = () => setMovementItem(null);

  const handleMovementChange = (e) => {
    const { name, value } = e.target;
    setMovement(prev => ({ ...prev, [name]: value }));
  };

  const handleMovementSubmit = async (e) => {
    e.preventDefault();
    setMovementError(null);

    try {
      await axios.post(`/api/inventory/${movementItem.id}/movements`, {
        type: movement.type,
        quantity: parseFloat(movement.quantity),
        note: movement.note || null
      });
      await fetchItems();
      closeMovement();
    } catch (err) {
      console.error('Error registering movement:', err);
      setMovementError(err.response?.data?.error || 'Error al registrar el movimiento');
    }
  };

  return (
    <>
      <section className="panel-section">
        <div className="section-header">
          <h2>Productos</h2>
          <button className="btn-primary" onClick={openNew}>
            <Plus size={15} /> Nuevo producto
          </button>
        </div>

        {loading ? (
          <div className="loading">Cargando productos...</div>
        ) : items.length === 0 ? (
          <div className="empty-state">
            <p>No hay productos cargados todavía</p>
          </div>
        ) : (
          <div className="inventory-list">
            <table className="inventory-table">
              <thead>
                <tr>
                  <th>Foto</th>
                  <th>Nombre</th>
                  <th>Unidades</th>
                  <th>Precio venta</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {items.map(item => (
                  <tr key={item.id}>
                    <td>
                      {productImage(item.image_url) ? (
                        <img src={productImage(item.image_url)} alt={item.name} className="product-thumb" />
                      ) : (
                        <div className="product-thumb product-thumb-empty" />
                      )}
                    </td>
                    <td className="client-name">{item.name}</td>
                    <td className="value-num">{item.current_stock}</td>
                    <td className="price">S/ {item.sale_price}</td>
                    <td className="actions">
                      <button className="btn-edit" onClick={() => openMovement(item, 'in')} title="Registrar entrada">
                        <ArrowUpCircle size={16} />
                      </button>
                      <button className="btn-edit" onClick={() => openMovement(item, 'out')} title="Registrar salida">
                        <ArrowDownCircle size={16} />
                      </button>
                      <button className="btn-edit" onClick={() => openEdit(item)} title="Editar">
                        <Pencil size={16} />
                      </button>
                      <button className="btn-edit" onClick={() => setItemToDelete(item)} title="Eliminar">
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing !== null && (
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <header className="modal-header">
              <h2>{editing === 'new' ? 'Nuevo producto' : 'Editar producto'}</h2>
              <button className="btn-close" onClick={closeModal}><X size={18} /></button>
            </header>

            <form onSubmit={handleSubmit} className="appointment-form">
              <div className="form-group">
                <label htmlFor="product-photo">Foto</label>
                <div className="photo-upload">
                  {productImage(form.image_url) ? (
                    <img src={productImage(form.image_url)} alt="" className="photo-preview" />
                  ) : (
                    <div className="photo-preview photo-preview-empty">
                      <ImagePlus size={22} />
                    </div>
                  )}
                  <label htmlFor="product-photo" className="btn-cancel photo-upload-btn">
                    {uploading ? 'Subiendo...' : 'Elegir foto'}
                  </label>
                  <input
                    id="product-photo"
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoChange}
                    disabled={uploading}
                    hidden
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="name">Nombre</label>
                <input id="name" name="name" value={form.name} onChange={handleChange} required />
              </div>

              <div className="form-group">
                <label htmlFor="current_stock">Unidades</label>
                <input id="current_stock" name="current_stock" type="number" step="1" min="0" value={form.current_stock} onChange={handleChange} required />
              </div>

              <div className="form-group">
                <label htmlFor="sale_price">Precio de venta (S/)</label>
                <input id="sale_price" name="sale_price" type="number" step="0.01" min="0" value={form.sale_price} onChange={handleChange} />
              </div>

              {error && <div className="error-message">{error}</div>}

              <div className="modal-actions">
                <button type="button" className="btn-cancel" onClick={closeModal}>Cancelar</button>
                <button type="submit" className="btn-save" disabled={saving || uploading}>
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {movementItem && (
        <div className="modal-overlay" onClick={closeMovement}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <header className="modal-header">
              <h2>{movement.type === 'in' ? 'Registrar entrada' : 'Registrar salida'} — {movementItem.name}</h2>
              <button className="btn-close" onClick={closeMovement}><X size={18} /></button>
            </header>

            <form onSubmit={handleMovementSubmit} className="appointment-form">
              <div className="form-group">
                <label htmlFor="mv-type">Tipo</label>
                <select id="mv-type" name="type" value={movement.type} onChange={handleMovementChange}>
                  <option value="in">Entrada (compra / reposición)</option>
                  <option value="out">Salida (uso / consumo)</option>
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="mv-quantity">Unidades</label>
                <input
                  id="mv-quantity"
                  name="quantity"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={movement.quantity}
                  onChange={handleMovementChange}
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="mv-note">Nota (opcional)</label>
                <input id="mv-note" name="note" value={movement.note} onChange={handleMovementChange} />
              </div>

              {movementError && <div className="error-message">{movementError}</div>}

              <div className="modal-actions">
                <button type="button" className="btn-cancel" onClick={closeMovement}>Cancelar</button>
                <button type="submit" className="btn-save">Registrar</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {itemToDelete && (
        <ConfirmDialog
          title="Eliminar producto"
          message={`¿Eliminar "${itemToDelete.name}" de productos?`}
          confirmLabel="Eliminar"
          danger
          onConfirm={() => { handleDelete(itemToDelete); setItemToDelete(null); }}
          onCancel={() => setItemToDelete(null)}
        />
      )}
    </>
  );
}
