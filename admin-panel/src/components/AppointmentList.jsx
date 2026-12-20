import { useState } from 'react';
import { CheckCircle2, XCircle, Clock, CheckCheck, Pencil } from 'lucide-react';
import AppointmentDetail from './AppointmentDetail';
import WhatsAppIcon from './WhatsAppIcon';
import './AppointmentList.css';

export default function AppointmentList({ appointments, onUpdate }) {
  const [selectedAppointment, setSelectedAppointment] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleEdit = (appointment) => {
    setSelectedAppointment(appointment);
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setSelectedAppointment(null);
    onUpdate();
  };

  // appointment_date es un string 'YYYY-MM-DD'; parsearlo con `new Date()` lo
  // interpreta como medianoche UTC y al convertir a hora local (Lima, UTC-5)
  // retrocede al dia anterior. Se formatea directo del string, sin pasar por Date.
  const formatDate = (dateStr) => {
    const [year, month, day] = dateStr.split('-');
    return `${day}/${month}/${year}`;
  };

  const getStatusBadgeClass = (status) => {
    switch (status) {
      case 'confirmed':
        return 'badge-confirmed';
      case 'cancelled':
        return 'badge-cancelled';
      case 'pending':
        return 'badge-pending';
      case 'completed':
        return 'badge-completed';
      default:
        return '';
    }
  };

  const getStatusIcon = (status) => {
    switch (status) {
      case 'confirmed':
        return CheckCircle2;
      case 'cancelled':
        return XCircle;
      case 'pending':
        return Clock;
      case 'completed':
        return CheckCheck;
      default:
        return null;
    }
  };

  const getStatusLabel = (status) => {
    switch (status) {
      case 'confirmed':
        return 'Confirmada';
      case 'cancelled':
        return 'Cancelada';
      case 'pending':
        return 'Pendiente';
      case 'completed':
        return 'Completada';
      default:
        return status;
    }
  };

  return (
    <>
      <div className="appointment-list">
        <table className="appointments-table">
          <thead>
            <tr>
              <th>Cliente</th>
              <th>Teléfono</th>
              <th>Servicio</th>
              <th>Barbero</th>
              <th>Fecha</th>
              <th>Hora</th>
              <th>Precio</th>
              <th>Estado</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {appointments.map((appointment) => {
              const StatusIcon = getStatusIcon(appointment.status);
              return (
                <tr key={appointment.id} className={`status-${appointment.status}`}>
                  <td className="client-name">{appointment.client_name || 'Sin nombre'}</td>
                  <td className="phone">
                    <span className="phone-cell">
                      {appointment.phone_number || '-'}
                      {appointment.phone_number && (
                        <a
                          href={`https://wa.me/${appointment.phone_number}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="whatsapp-link"
                          title="Escribir por WhatsApp"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <WhatsAppIcon size={15} />
                        </a>
                      )}
                    </span>
                  </td>
                  <td className="service">{appointment.service_name}</td>
                  <td className="barber">{appointment.barber_name}</td>
                  <td className="date">{formatDate(appointment.appointment_date)}</td>
                  <td className="time">{appointment.appointment_time}</td>
                  <td className="price">S/ {appointment.price}</td>
                  <td className="status">
                    <span className={`badge ${getStatusBadgeClass(appointment.status)}`}>
                      {StatusIcon && <StatusIcon size={13} />}
                      {getStatusLabel(appointment.status)}
                    </span>
                  </td>
                  <td className="actions">
                    <button
                      className="btn-edit"
                      onClick={() => handleEdit(appointment)}
                      title="Editar cita"
                    >
                      <Pencil size={16} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {isModalOpen && selectedAppointment && (
        <AppointmentDetail
          appointment={selectedAppointment}
          onClose={handleCloseModal}
        />
      )}
    </>
  );
}
