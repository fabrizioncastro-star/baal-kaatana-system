import { useState, useEffect } from 'react';
import axios from 'axios';
import { Plus, Pencil, Trash2, X, Award } from 'lucide-react';
import ConfirmDialog from './ConfirmDialog';
import './AppointmentDetail.css';
import './AppointmentList.css';
import './Fidelizacion.css';

const emptyRewardForm = { visits_required: '', reward_description: '' };

export default function Fidelizacion() {
  const [rewards, setRewards] = useState([]);
  const [loading, setLoading] = useState(true);

  const [editingReward, setEditingReward] = useState(null); // 'new' | id | null
  const [rewardForm, setRewardForm] = useState(emptyRewardForm);
  const [rewardError, setRewardError] = useState(null);
  const [savingReward, setSavingReward] = useState(false);
  const [rewardToDelete, setRewardToDelete] = useState(null);

  useEffect(() => {
    fetchRewards();
  }, []);

  const fetchRewards = async () => {
    try {
      const res = await axios.get('/api/loyalty-rewards');
      setRewards(res.data);
    } catch (err) {
      console.error('Error fetching loyalty rewards:', err);
    } finally {
      setLoading(false);
    }
  };

  const openNewReward = () => {
    setRewardForm(emptyRewardForm);
    setRewardError(null);
    setEditingReward('new');
  };

  const openEditReward = (reward) => {
    setRewardForm({ visits_required: reward.visits_required, reward_description: reward.reward_description });
    setRewardError(null);
    setEditingReward(reward.id);
  };

  const closeRewardModal = () => setEditingReward(null);

  const handleRewardChange = (e) => {
    const { name, value } = e.target;
    setRewardForm(prev => ({ ...prev, [name]: value }));
  };

  const handleRewardSubmit = async (e) => {
    e.preventDefault();
    setSavingReward(true);
    setRewardError(null);

    try {
      const payload = {
        visits_required: parseInt(rewardForm.visits_required, 10),
        reward_description: rewardForm.reward_description
      };

      if (editingReward === 'new') {
        await axios.post('/api/loyalty-rewards', payload);
      } else {
        await axios.put(`/api/loyalty-rewards/${editingReward}`, payload);
      }

      await fetchRewards();
      closeRewardModal();
    } catch (err) {
      console.error('Error saving loyalty reward:', err);
      setRewardError(err.response?.data?.error || 'Error al guardar el hito');
    } finally {
      setSavingReward(false);
    }
  };

  const handleDeleteReward = async (reward) => {
    try {
      await axios.delete(`/api/loyalty-rewards/${reward.id}`);
      await fetchRewards();
    } catch (err) {
      console.error('Error deleting loyalty reward:', err);
    }
  };

  return (
    <>
      <section className="panel-section">
        <div className="section-header">
          <h2>Hitos de fidelización</h2>
          <button className="btn-primary" onClick={openNewReward}>
            <Plus size={15} /> Nuevo hito
          </button>
        </div>

        {loading ? (
          <div className="loading">Cargando...</div>
        ) : rewards.length === 0 ? (
          <div className="empty-state">
            <p>No hay hitos configurados todavía</p>
          </div>
        ) : (
          <div className="rewards-list">
            {rewards.map(reward => (
              <div key={reward.id} className="reward-card">
                <div className="reward-icon"><Award size={20} strokeWidth={1.75} /></div>
                <div className="reward-info">
                  <p className="reward-visits">Visita {reward.visits_required}</p>
                  <p className="reward-desc">{reward.reward_description}</p>
                </div>
                <div className="actions">
                  <button className="btn-edit" onClick={() => openEditReward(reward)} title="Editar">
                    <Pencil size={16} />
                  </button>
                  <button className="btn-edit" onClick={() => setRewardToDelete(reward)} title="Eliminar">
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {editingReward !== null && (
        <div className="modal-overlay" onClick={closeRewardModal}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <header className="modal-header">
              <h2>{editingReward === 'new' ? 'Nuevo hito' : 'Editar hito'}</h2>
              <button className="btn-close" onClick={closeRewardModal}><X size={18} /></button>
            </header>

            <form onSubmit={handleRewardSubmit} className="appointment-form">
              <div className="form-group">
                <label htmlFor="visits_required">Cantidad de visitas</label>
                <input
                  id="visits_required"
                  name="visits_required"
                  type="number"
                  min="1"
                  step="1"
                  value={rewardForm.visits_required}
                  onChange={handleRewardChange}
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="reward_description">Recompensa</label>
                <input
                  id="reward_description"
                  name="reward_description"
                  value={rewardForm.reward_description}
                  onChange={handleRewardChange}
                  placeholder="50% de descuento, corte gratis..."
                  required
                />
              </div>

              {rewardError && <div className="error-message">{rewardError}</div>}

              <div className="modal-actions">
                <button type="button" className="btn-cancel" onClick={closeRewardModal}>Cancelar</button>
                <button type="submit" className="btn-save" disabled={savingReward}>
                  {savingReward ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {rewardToDelete && (
        <ConfirmDialog
          title="Eliminar hito"
          message={`¿Eliminar el hito de ${rewardToDelete.visits_required} visitas?`}
          confirmLabel="Eliminar"
          danger
          onConfirm={() => { handleDeleteReward(rewardToDelete); setRewardToDelete(null); }}
          onCancel={() => setRewardToDelete(null)}
        />
      )}
    </>
  );
}
