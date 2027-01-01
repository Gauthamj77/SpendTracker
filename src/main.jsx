import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import { consumeRedirectResult } from './lib/auth.js'
import './styles/global.css'

// Pick up a Google sign-in result from the URL before the router reads it.
consumeRedirectResult()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter basename="/SpendTracker">
      <App />
    </BrowserRouter>
  </React.StrictMode>
)
