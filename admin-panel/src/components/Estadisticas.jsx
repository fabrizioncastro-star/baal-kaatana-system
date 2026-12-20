import { useState, useEffect } from 'react';
import axios from 'axios';
import { Bot, User, TrendingUp, TrendingDown, Wallet, Trophy, ShoppingCart, Percent, Coffee } from 'lucide-react';
import './Statistics.css';
import './Estadisticas.css';

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const currentYearMonth = () => {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
};

export default function Estadisticas() {
  const [{ year, month }, setPeriod] = useState(currentYearMonth());
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchStats();
  }, [year, month]);

  const fetchStats = async () => {
    setLoading(true);
    try {
      const res = await axios.get('/api/stats/monthly', { params: { year, month } });
      setStats(res.data);
    } catch (err) {
      console.error('Error fetching monthly stats:', err);
    } finally {
      setLoading(false);
    }
  };

  const changeMonth = (delta) => {
    setPeriod(prev => {
      let newMonth = prev.month + delta;
      let newYear = prev.year;
      if (newMonth > 12) { newMonth = 1; newYear += 1; }
      if (newMonth < 1) { newMonth = 12; newYear -= 1; }
      return { year: newYear, month: newMonth };
    });
  };

  const totalAppointments = stats ? stats.appointmentsBySource.bot + stats.appointmentsBySource.walk_in : 0;

  return (
    <section className="panel-section">
      <div className="section-header">
        <h2>Estadísticas</h2>
        <div className="month-selector">
          <button className="month-nav-btn" onClick={() => changeMonth(-1)}>‹</button>
          <span className="month-label">{MONTH_NAMES[month - 1]} {year}</span>
          <button className="month-nav-btn" onClick={() => changeMonth(1)}>›</button>
        </div>
      </div>

      {loading || !stats ? (
        <div className="loading">Cargando estadísticas...</div>
      ) : (
        <>
          <div className="stats-grid-monthly">
            <div className="stat-card">
              <div className="stat-icon"><Bot size={24} strokeWidth={1.75} /></div>
              <div className="stat-content">
                <p className="stat-label">Citas por bot</p>
                <p className="stat-value">{stats.appointmentsBySource.bot}</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon"><User size={24} strokeWidth={1.75} /></div>
              <div className="stat-content">
                <p className="stat-label">Citas presenciales</p>
                <p className="stat-value">{stats.appointmentsBySource.walk_in}</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon"><TrendingUp size={24} strokeWidth={1.75} /></div>
              <div className="stat-content">
                <p className="stat-label">Ingresos</p>
                <p className="stat-value">S/ {stats.revenue}</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon"><ShoppingCart size={24} strokeWidth={1.75} /></div>
              <div className="stat-content">
                <p className="stat-label">Venta de productos</p>
                <p className="stat-value">S/ {stats.productRevenue}</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon"><Percent size={24} strokeWidth={1.75} /></div>
              <div className="stat-content">
                <p className="stat-label">Comisiones</p>
                <p className="stat-value">S/ {stats.totalCommissions}</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon"><TrendingDown size={24} strokeWidth={1.75} /></div>
              <div className="stat-content">
                <p className="stat-label">Egresos</p>
                <p className="stat-value">S/ {stats.totalExpenses}</p>
              </div>
            </div>
            <div className={`stat-card ${stats.netIncome >= 0 ? 'net-positive' : 'net-negative'}`}>
              <div className="stat-icon"><Wallet size={24} strokeWidth={1.75} /></div>
              <div className="stat-content">
                <p className="stat-label">Ingreso neto</p>
                <p className="stat-value">S/ {stats.netIncome}</p>
              </div>
            </div>
          </div>

          <p className="total-appointments-note">{totalAppointments} citas en total este mes</p>

          <div className="stats-columns">
            <div className="stats-column">
              <h3><Trophy size={16} strokeWidth={1.75} /> Ranking de barberos</h3>
              {stats.topBarbers.length === 0 ? (
                <p className="empty-note">Sin citas este mes</p>
              ) : (
                <ol className="ranking-list">
                  {stats.topBarbers.map((b, i) => (
                    <li key={b.barber_name}>
                      <span className="ranking-position">{i + 1}</span>
                      <span className="ranking-name">{b.barber_name}</span>
                      <span className="ranking-count">{b.appointment_count} citas</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="stats-column">
              <h3>Egresos por categoría</h3>
              {stats.expensesByCategory.length === 0 ? (
                <p className="empty-note">Sin egresos este mes</p>
              ) : (
                <ul className="category-list">
                  {stats.expensesByCategory.map(e => (
                    <li key={e.category}>
                      <span className="category-name">{e.category}</span>
                      <span className="category-amount">S/ {e.total}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="stats-columns">
            <div className="stats-column">
              <h3>Gastos fijos vs. operativos</h3>
              <ul className="category-list">
                <li>
                  <span className="category-name">Gastos fijos</span>
                  <span className="category-amount">S/ {stats.totalFixed}</span>
                </li>
                <li>
                  <span className="category-name">Gastos operativos</span>
                  <span className="category-amount">S/ {stats.totalOperational}</span>
                </li>
              </ul>
            </div>

            <div className="stats-column">
              <h3>Sueldos del mes</h3>
              {stats.salaries.length === 0 ? (
                <p className="empty-note">Sin sueldos cargados este mes</p>
              ) : (
                <ul className="category-list">
                  {stats.salaries.map((s, i) => (
                    <li key={i}>
                      <span className="category-name">{s.employee_name}</span>
                      <span className="category-amount">S/ {s.amount}</span>
                    </li>
                  ))}
                  <li className="category-total">
                    <span className="category-name">Total</span>
                    <span className="category-amount">S/ {stats.totalSalaries}</span>
                  </li>
                </ul>
              )}
            </div>
          </div>

          <div className="stats-columns">
            <div className="stats-column">
              <h3><Trophy size={16} strokeWidth={1.75} /> Ranking de venta de productos</h3>
              {stats.barberProductRanking.length === 0 ? (
                <p className="empty-note">Sin ventas de productos este mes</p>
              ) : (
                <ol className="ranking-list">
                  {stats.barberProductRanking.map((b, i) => (
                    <li key={b.barber_name}>
                      <span className="ranking-position">{i + 1}</span>
                      <span className="ranking-name">{b.barber_name}</span>
                      <span className="ranking-count">{b.units_sold} un. · S/ {b.commission} com.</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="stats-column">
              <h3>Rotación de productos</h3>
              {stats.productRotation.length === 0 ? (
                <p className="empty-note">Sin ventas de productos este mes</p>
              ) : (
                <ul className="category-list">
                  {stats.productRotation.map(p => (
                    <li key={p.item_name}>
                      <span className="category-name">{p.item_name}</span>
                      <span className="category-amount">{p.units_sold} un.</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="stats-columns">
            <div className="stats-column">
              <h3><Coffee size={16} strokeWidth={1.75} /> Bebidas de cortesía</h3>
              {stats.courtesyConsumption.length === 0 ? (
                <p className="empty-note">Sin bebidas registradas este mes</p>
              ) : (
                <>
                  <ul className="category-list">
                    {stats.courtesyConsumption.map(c => (
                      <li key={c.item_name}>
                        <span className="category-name">{c.item_name}</span>
                        <span className="category-amount">{c.count}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="field-hint">
                    {totalAppointments} citas este mes — compara contra las bebidas consumidas para ver si es proporcional.
                  </p>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
