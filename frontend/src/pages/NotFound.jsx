import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="page page--narrow">
      <div className="empty-state">
        <span className="empty-state__icon" aria-hidden="true"><Compass size={22} /></span>
        <h1 className="empty-state__title">This road doesn’t lead anywhere</h1>
        <p className="empty-state__text">The page you were looking for doesn’t exist or has moved.</p>
        <Link to="/home" className="btn btn-primary">Back to your dashboard</Link>
      </div>
    </div>
  );
}
