import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { closeNativeMenu } from './nativeMenu.js';
import './index.css'; // <--- BU SATIRI EKLEYİN
import './styles/main.css';

import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';

closeNativeMenu();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);