import React from 'react'
import ReactDOM from 'react-dom/client'
import axios from 'axios'
import App from './App.jsx'
import { API_BASE_URL } from './config.js'
import { setupAuthInterceptors } from './utils/auth.js'

axios.defaults.baseURL = API_BASE_URL
axios.defaults.headers.common['ngrok-skip-browser-warning'] = 'true'
setupAuthInterceptors()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
