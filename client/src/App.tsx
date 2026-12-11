import { useEffect } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { applyTheme, getInitialTheme } from './components/ThemeToggle';
import { HomePage } from './pages/HomePage';
import { SpeakerPage } from './pages/SpeakerPage';
import { ListenerPage } from './pages/ListenerPage';

export function App() {
  useEffect(() => {
    applyTheme(getInitialTheme());
  }, []);

  return (
    <div className="app-bg">
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/speaker/:roomId" element={<SpeakerPage />} />
          <Route path="/room/:roomId" element={<ListenerPage />} />
        </Routes>
      </BrowserRouter>
    </div>
  );
}

export default App;
