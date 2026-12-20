import { Calendar, CheckCircle2, Users, DollarSign } from 'lucide-react';
import './Statistics.css';

export default function Statistics({ stats }) {
  const statCards = [
    {
      icon: Calendar,
      label: 'Total Citas',
      value: stats.totalAppointments,
      color: 'blue'
    },
    {
      icon: CheckCircle2,
      label: 'Completadas',
      value: stats.completedAppointments,
      color: 'green'
    },
    {
      icon: Users,
      label: 'Clientes',
      value: stats.totalClients,
      color: 'purple'
    },
    {
      icon: DollarSign,
      label: 'Ingresos',
      value: `S/ ${stats.revenue}`,
      color: 'gold'
    }
  ];

  return (
    <section className="statistics">
      <div className="stats-grid">
        {statCards.map((stat, index) => {
          const Icon = stat.icon;
          return (
            <div key={index} className={`stat-card stat-${stat.color}`}>
              <div className="stat-icon">
                <Icon size={26} strokeWidth={1.75} />
              </div>
              <div className="stat-content">
                <p className="stat-label">{stat.label}</p>
                <p className="stat-value">{stat.value}</p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
