import { useNavigate } from 'react-router-dom';

export default function Home() {
  const navigate = useNavigate();
  const start = (color) => navigate(`/play?color=${color}`);
  return (
    <div className="home">
      <div className="home-card">
        <div className="king-mark">♞</div>
        <h1>NuBot</h1>
        <div className="sub">A chess bot that plays like a human — sometimes brilliantly, sometimes not.</div>
        <button className="cta" onClick={() => start('w')}>Play vs Bot</button>
        <div className="side-pick">
          <button className="side-btn" onClick={() => start('w')} title="Play white">♔ White</button>
          <button className="side-btn" onClick={() => start(Math.random() < 0.5 ? 'w' : 'b')} title="Random side">⇅ Random</button>
          <button className="side-btn" onClick={() => start('b')} title="Play black">♚ Black</button>
        </div>
      </div>
    </div>
  );
}
