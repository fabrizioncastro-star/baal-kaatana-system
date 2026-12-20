import { useEffect, useState } from 'react';
import io from 'socket.io-client';
import { API_BASE_URL } from '../config.js';
import { getToken, logout } from '../utils/auth.js';

export const useSocket = () => {
  const [socket, setSocket] = useState(null);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    const newSocket = io(API_BASE_URL, {
      // Polling primero (siempre funciona, tambien detras del proxy de Hostinger) y
      // luego sube a websocket si el proxy lo deja pasar. Con ['websocket','polling']
      // el cliente NO cae a polling si el websocket falla (socket.io-client 4.8.3,
      // sin tryAllTransports): se probo con un proxy que corta el Upgrade.
      transports: ['polling', 'websocket'],
      // Funcion: el token se lee en cada conexion (y reconexion) del socket.
      auth: (cb) => cb({ token: getToken() }),
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: 5,
      extraHeaders: {
        'ngrok-skip-browser-warning': 'true'
      }
    });

    newSocket.on('connect', () => {
      console.log('Connected to socket server');
      setIsConnected(true);
    });

    newSocket.on('disconnect', () => {
      console.log('Disconnected from socket server');
      setIsConnected(false);
    });

    newSocket.on('connect_error', (error) => {
      console.error('Socket connection error:', error);
      // El backend rechaza el socket si el token de admin ya no vale.
      if (error.message === 'No autorizado') {
        logout();
      }
    });

    setSocket(newSocket);

    return () => {
      newSocket.close();
    };
  }, []);

  return { socket, isConnected };
};
