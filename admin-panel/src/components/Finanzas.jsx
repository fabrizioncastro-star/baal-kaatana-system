import { useState, useEffect } from 'react';
import axios from 'axios';
import { Plus, Pencil, Trash2, X } from 'lucide-react';
import ConfirmDialog from './ConfirmDialog';
import './AppointmentDetail.css';
import './AppointmentList.css';
import './ConfirmDialog.css';
import './Finanzas.css';

const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const emptyForm = {
  kind: 'producto',
  inventory_item_id: '',
  quantity: '',
  service_type: '',
  amount: '',
  expense_date: todayLocal(),
  description: ''
};

const emptyEditForm = { amount: '', expense_date: '', description: '' };

export default function Finanzas() {
  const [expenses, setExpenses] = useState([]);
  const [inventoryItems, setInventoryItems] = useState([]);
  const [expenseTypes, setExpenseTypes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null); // expense object | null
  const [form, setForm] = useState(emptyForm);
  const [editForm, setEditForm] = useState(emptyEditForm);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [expenseToDelete, setExpenseToDelete] = useState(null);
  const [addingType, setAddingType] = useState(false);
  const [newTypeName, setNewTypeName] = useState('');
  const [newTypeCategory, setNewTypeCategory] = useState('operativo');
  const [newTypeError, setNewTypeError] = useState(null);

  useEffect(() => {
    fetchExpenses();
    fetchInventoryItems();
    fetchExpenseTypes();
  }, []);

  const fetchExpenses = async () => {
    try {
      const res = await axios.get('/api/expenses');
      setExpenses(res.data);
      setLoading(false);
    } catch (err) {
      console.error('Error fetching expenses:', err);
      setLoading(false);
    }
  };

  const fetchInventoryItems = async () => {
    try {
      const res = await axios.get('/api/inventory');
      setInventoryItems(res.data);
    } catch (err) {
      console.error('Error fetching inventory items:', err);
    }
  };

  const fetchExpenseTypes = async () => {
    try {
      const res = await axios.get('/api/expense-types');
      setExpenseTypes(res.data);
    } catch (err) {
      console.error('Error fetching expense types:', err);
    }
  };

  const openAddType = () => {
    setNewTypeName('');
    setNewTypeCategory('operativo');
    setNewTypeError(null);
    setAddingType(true);
  };

  const closeAddType = () => setAddingType(false);

  const handleAddExpenseType = async (e) => {
    e.preventDefault();
    if (!newTypeName.trim()) return;

    try {
      const res = await axios.post('/api/expense-types', { name: newTypeName.trim(), category: newTypeCategory });
      setExpenseTypes(prev => [...prev, res.data].sort((a, b) => a.name.localeCompare(b.name)));
      setForm(prev => ({ ...prev, service_type: res.data.name }));
      closeAddType();
    } catch (err) {
      console.error('Error creating expense type:', err);
      setNewTypeError(err.response?.data?.error || 'Error al crear el tipo de egreso');
    }
  };

  const openNew = () => {
    setForm(emptyForm);
    setError(null);
    setCreating(true);
  };

  const closeNew = () => setCreating(false);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const payload = {
        kind: form.kind,
        amount: parseFloat(form.amount),
        expense_date: form.expense_date,
        description: form.description || null
      };

      if (form.kind === 'producto') {
        payload.inventory_item_id = form.inventory_item_id;
        payload.quantity = parseFloat(form.quantity);
      } else if (form.kind === 'servicio') {
        payload.service_type = form.service_type;
      }

      await axios.post('/api/expenses', payload);
      await Promise.all([fetchExpenses(), fetchInventoryItems()]);
      closeNew();
    } catch (err) {
      console.error('Error saving expense:', err);
      setError(err.response?.data?.error || 'Error al guardar el egreso');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (expense) => {
    setEditForm({
      amount: expense.amount,
      expense_date: expense.expense_date,
      description: expense.description || ''
    });
    setError(null);
    setEditing(expense);
  };

  const closeEdit = () => setEditing(null);

  const handleEditChange = (e) => {
    const { name, value } = e.target;
    setEditForm(prev => ({ ...prev, [name]: value }));
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      await axios.put(`/api/expenses/${editing.id}`, {
        amount: parseFloat(editForm.amount),
        expense_date: editForm.expense_date,
        description: editForm.description || null
      });
      await fetchExpenses();
      closeEdit();
    } catch (err) {
      console.error('Error updating expense:', err);
      setError(err.response?.data?.error || 'Error al actualizar el egreso');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (expense) => {
    try {
      await axios.delete(`/api/expenses/${expense.id}`);
      await Promise.all([fetchExpenses(), fetchInventoryItems()]);
    } catch (err) {
      console.error('Error deleting expense:', err);
    }
  };

  const getDetailLabel = (expense) => {
    if (expense.kind === 'producto') {
      return `${expense.item_name || 'Producto eliminado'} (${expense.quantity} unid.)`;
    }
    if (expense.kind === 'sueldo') {
      return expense.description;
    }
    return expense.service_type;
  };

  const getKindLabel = (kind) => {
    if (kind === 'producto') return 'Producto';
    if (kind === 'sueldo') return 'Sueldo';
    return 'Servicio/Otros';
  };

  const total = expenses.reduce((sum, e) => sum + e.amount, 0);

  return (
    <>
    <section className="panel-section">
      <div className="section-header">
        <h2>Finanzas</h2>
        <button className="btn-primary" onClick={openNew}>
          <Plus size={15} /> Nuevo egreso
        </button>
      </div>

      {loading ? (
        <div className="loading">Cargando egresos...</div>
      ) : expenses.length === 0 ? (
        <div className="empty-state">
          <p>No hay egresos cargados todavía</p>
        </div>
      ) : (
        <>
          <div className="expenses-total">Total: S/ {total.toFixed(2)}</div>
          <div className="expenses-list">
            <table className="expenses-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Tipo</th>
                  <th>Detalle</th>
                  <th>Monto</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {expenses.map(expense => (
                  <tr key={expense.id}>
                    <td className="date">{expense.expense_date}</td>
                    <td>
                      <span className="badge badge-pending">
                        {getKindLabel(expense.kind)}
                      </span>
                    </td>
                    <td className="client-name">{getDetailLabel(expense)}</td>
                    <td className="price">S/ {expense.amount}</td>
                    <td className="actions">
                      <button className="btn-edit" onClick={() => openEdit(expense)} title="Editar">
                        <Pencil size={16} />
                      </button>
                      <button className="btn-edit" onClick={() => setExpenseToDelete(expense)} title="Eliminar">
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {creating && (
        <div className="modal-overlay" onClick={closeNew}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <header className="modal-header">
              <h2>Nuevo egreso</h2>
              <button className="btn-close" onClick={closeNew}><X size={18} /></button>
            </header>

            <form onSubmit={handleSubmit} className="appointment-form">
              <div className="form-group">
                <label htmlFor="kind">Tipo de egreso</label>
                <select id="kind" name="kind" value={form.kind} onChange={handleChange}>
                  <option value="producto">Producto (de inventario)</option>
                  <option value="servicio">Servicio/Otros</option>
                  <option value="sueldo">Sueldo (personal)</option>
                </select>
              </div>

              {form.kind === 'producto' && (
                <>
                  <div className="form-group">
                    <label htmlFor="inventory_item_id">Producto</label>
                    <select
                      id="inventory_item_id"
                      name="inventory_item_id"
                      value={form.inventory_item_id}
                      onChange={handleChange}
                      required
                    >
                      <option value="" disabled>Elige un producto</option>
                      {inventoryItems.map(item => (
                        <option key={item.id} value={item.id}>{item.name}</option>
                      ))}
                    </select>
                    {inventoryItems.length === 0 && (
                      <p className="field-hint">No hay productos cargados en Inventario todavía.</p>
                    )}
                  </div>
                  <div className="form-group">
                    <label htmlFor="quantity">Cantidad</label>
                    <input id="quantity" name="quantity" type="number" step="0.01" min="0.01" value={form.quantity} onChange={handleChange} required />
                  </div>
                </>
              )}

              {form.kind === 'servicio' && (
                <div className="form-group">
                  <label htmlFor="service_type">Tipo</label>
                  <div className="inline-select-row">
                    <select id="service_type" name="service_type" value={form.service_type} onChange={handleChange} required>
                      <option value="" disabled>Elige un tipo</option>
                      {expenseTypes.map(type => (
                        <option key={type.id} value={type.name}>{type.name} ({type.category === 'fijo' ? 'Fijo' : 'Operativo'})</option>
                      ))}
                    </select>
                    <button type="button" className="btn-add-type" onClick={openAddType} title="Añadir tipo de egreso">
                      <Plus size={16} />
                    </button>
                  </div>
                </div>
              )}

              {form.kind === 'sueldo' && (
                <div className="form-group">
                  <label htmlFor="employee_name">Nombre del empleado</label>
                  <input id="employee_name" name="description" value={form.description} onChange={handleChange} required />
                </div>
              )}

              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="amount">Monto (S/)</label>
                  <input id="amount" name="amount" type="number" step="0.01" min="0" value={form.amount} onChange={handleChange} required />
                </div>
                <div className="form-group">
                  <label htmlFor="expense_date">Fecha</label>
                  <input id="expense_date" name="expense_date" type="date" value={form.expense_date} onChange={handleChange} required />
                </div>
              </div>

              {form.kind !== 'sueldo' && (
                <div className="form-group">
                  <label htmlFor="description">Descripción (opcional)</label>
                  <input id="description" name="description" value={form.description} onChange={handleChange} />
                </div>
              )}

              {error && <div className="error-message">{error}</div>}

              <div className="modal-actions">
                <button type="button" className="btn-cancel" onClick={closeNew}>Cancelar</button>
                <button type="submit" className="btn-save" disabled={saving}>
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editing && (
        <div className="modal-overlay" onClick={closeEdit}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <header className="modal-header">
              <h2>Editar egreso</h2>
              <button className="btn-close" onClick={closeEdit}><X size={18} /></button>
            </header>

            <form onSubmit={handleEditSubmit} className="appointment-form">
              <div className="form-group">
                <label>Tipo</label>
                <p className="static-value">
                  {getKindLabel(editing.kind)} — {getDetailLabel(editing)}
                </p>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="edit-amount">Monto (S/)</label>
                  <input id="edit-amount" name="amount" type="number" step="0.01" min="0" value={editForm.amount} onChange={handleEditChange} required />
                </div>
                <div className="form-group">
                  <label htmlFor="edit-date">Fecha</label>
                  <input id="edit-date" name="expense_date" type="date" value={editForm.expense_date} onChange={handleEditChange} required />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="edit-description">Descripción (opcional)</label>
                <input id="edit-description" name="description" value={editForm.description} onChange={handleEditChange} />
              </div>

              <p className="field-hint">El tipo, producto y cantidad no se pueden editar (para no desajustar el stock). Si te equivocaste, elimina el egreso y cárgalo de nuevo.</p>

              {error && <div className="error-message">{error}</div>}

              <div className="modal-actions">
                <button type="button" className="btn-cancel" onClick={closeEdit}>Cancelar</button>
                <button type="submit" className="btn-save" disabled={saving}>
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>

    {expenseToDelete && (
      <ConfirmDialog
        title="Eliminar egreso"
        message={
          expenseToDelete.kind === 'producto'
            ? `¿Eliminar este egreso? Se le van a restar ${expenseToDelete.quantity} unidades a "${expenseToDelete.item_name}" del inventario.`
            : '¿Eliminar este egreso?'
        }
        confirmLabel="Eliminar"
        danger
        onConfirm={() => { handleDelete(expenseToDelete); setExpenseToDelete(null); }}
        onCancel={() => setExpenseToDelete(null)}
      />
    )}

    {addingType && (
      <div className="confirm-overlay" onClick={(e) => { e.stopPropagation(); closeAddType(); }}>
        <div className="confirm-box" onClick={e => e.stopPropagation()}>
          <h3 className="confirm-title">Nuevo tipo de egreso</h3>
          <form onSubmit={handleAddExpenseType}>
            <div className="form-group">
              <label htmlFor="new-type-name">Nombre</label>
              <input
                id="new-type-name"
                value={newTypeName}
                onChange={(e) => setNewTypeName(e.target.value)}
                placeholder="Alquiler, Mantenimiento..."
                autoFocus
                required
              />
            </div>

            <div className="form-group">
              <label>¿Es un gasto fijo o puntual?</label>
              <div className="type-choice-row">
                <button
                  type="button"
                  className={newTypeCategory === 'fijo' ? 'btn-save' : 'btn-cancel'}
                  onClick={() => setNewTypeCategory('fijo')}
                >
                  Fijo (recurrente)
                </button>
                <button
                  type="button"
                  className={newTypeCategory === 'operativo' ? 'btn-save' : 'btn-cancel'}
                  onClick={() => setNewTypeCategory('operativo')}
                >
                  Operativo (puntual)
                </button>
              </div>
            </div>

            {newTypeError && <div className="error-message">{newTypeError}</div>}

            <div className="confirm-actions">
              <button type="button" className="btn-cancel" onClick={closeAddType}>Cancelar</button>
              <button type="submit" className="btn-save" disabled={!newTypeName.trim()}>Crear</button>
            </div>
          </form>
        </div>
      </div>
    )}
    </>
  );
}
