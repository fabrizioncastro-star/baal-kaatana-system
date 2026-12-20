import { useEffect, useState } from 'react';
import axios from 'axios';
import { Plus } from 'lucide-react';
import { useSocket } from '../hooks/useSocket';
import AgendaBoard from './AgendaBoard';
import WalkInAppointment from './WalkInAppointment';
import { todayInLima, addDays, formatDateHeading } from '../utils/scheduling';
import './Dashboard.css';

export default function Dashboard() {
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [selectedDate, setSelectedDate] = useState(todayInLima());
  const { socket, isConnected } = useSocket();

  // Cargar citas iniciales
  useEffect(() => {
    fetchAppointments();
  }, []);

  // Escuchar eventos de Socket.io
  useEffect(() => {
    if (!socket) return;

    socket.on('load_appointments', (data) => {
      setAppointments(data);
      setLoading(false);
    });

    socket.on('new_appointment', (appointment) => {
      setAppointments(prev => [appointment, ...prev]);
    });

    socket.on('appointment_updated', (appointment) => {
      setAppointments(prev =>
        prev.map(a => a.id === appointment.id ? appointment : a)
      );
    });

    socket.on('appointment_cancelled', (data) => {
      setAppointments(prev =>
        prev.map(a => a.id === data.id ? { ...a, status: 'cancelled' } : a)
      );
    });

    return () => {
      socket.off('load_appointments');
      socket.off('new_appointment');
      socket.off('appointment_updated');
      socket.off('appointment_cancelled');
    };
  }, [socket]);

  const fetchAppointments = async () => {
    try {
      const response = await axios.get('/api/appointments');
      setAppointments(response.data);
      setLoading(false);
    } catch (error) {
      console.error('Error fetching appointments:', error);
      setLoading(false);
    }
  };

  return (
    <>
      <section className="panel-section agenda-panel">
        <div className="section-header">
          <h2>Citas Reservadas</h2>
          <div className="filters">
            <div className="connection-status">
              <span className={`status-dot ${isConnected ? 'connected' : 'disconnected'}`}></span>
              <span>{isConnected ? 'Conectado' : 'Desconectado'}</span>
            </div>
            <div className="agenda-datenav">
              <button className="agenda-nav-btn" onClick={() => setSelectedDate(d => addDays(d, -1))} aria-label="Día anterior">
                <span className="agenda-nav-arrow">&#8249;</span>
              </button>
              <div className="agenda-date-label">{formatDateHeading(selectedDate)}</div>
              <button className="agenda-nav-btn" onClick={() => setSelectedDate(d => addDays(d, 1))} aria-label="Día siguiente">
                <span className="agenda-nav-arrow">&#8250;</span>
              </button>
              {selectedDate !== todayInLima() && (
                <button className="agenda-today-btn" onClick={() => setSelectedDate(todayInLima())}>Hoy</button>
              )}
            </div>
            <button className="btn-primary" onClick={() => setShowWalkIn(true)}>
              <Plus size={15} /> Nueva cita
            </button>
          </div>
        </div>

        {loading ? (
          <div className="loading">Cargando citas...</div>
        ) : (
          <AgendaBoard
            appointments={appointments}
            onUpdate={fetchAppointments}
            selectedDate={selectedDate}
          />
        )}
      </section>

      {showWalkIn && (
        <WalkInAppointment
          onClose={() => setShowWalkIn(false)}
          onCreated={() => {
            setShowWalkIn(false);
            fetchAppointments();
          }}
        />
      )}
    </>
  );
}
