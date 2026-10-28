import ActivityList from '../components/ActivityList.jsx';

export default function Activity() {
  return (
    <>
      <h1>Activity</h1>
      <p className="muted lead">Your latest bookings, reservations, orders, and demo transactions across all services.</p>
      <ActivityList limit={50} />
    </>
  );
}
