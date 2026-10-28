import { Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Activity from './pages/Activity.jsx';
import ModulePage from './pages/ModulePage.jsx';
import Profile from './pages/Profile.jsx';
import AdminOverview from './pages/AdminOverview.jsx';
import AdminUsers from './pages/AdminUsers.jsx';
import AdminAudit from './pages/AdminAudit.jsx';
import HospitalityLayout from './pages/hospitality/HospitalityLayout.jsx';
import HospitalityHome from './pages/hospitality/HospitalityHome.jsx';
import RoomDetail from './pages/hospitality/RoomDetail.jsx';
import MyBookings from './pages/hospitality/MyBookings.jsx';
import EntertainmentLayout from './pages/entertainment/EntertainmentLayout.jsx';
import EventsHome from './pages/entertainment/EventsHome.jsx';
import EventDetail from './pages/entertainment/EventDetail.jsx';
import MyTickets from './pages/entertainment/MyTickets.jsx';
import RetailLayout from './pages/retail/RetailLayout.jsx';
import Shop from './pages/retail/Shop.jsx';
import ProductDetail from './pages/retail/ProductDetail.jsx';
import Cart from './pages/retail/Cart.jsx';
import Checkout from './pages/retail/Checkout.jsx';
import MyOrders from './pages/retail/MyOrders.jsx';
import OrderDetail from './pages/retail/OrderDetail.jsx';
import ManageRetail from './pages/manage/ManageRetail.jsx';
import FinanceLayout from './pages/finance/FinanceLayout.jsx';
import FinanceOverview from './pages/finance/FinanceOverview.jsx';
import Expenses from './pages/finance/Expenses.jsx';
import Wallet from './pages/finance/Wallet.jsx';
import ManageFinance from './pages/manage/ManageFinance.jsx';
import Notifications from './pages/Notifications.jsx';
import ManageLayout from './pages/manage/ManageLayout.jsx';
import ManageHome from './pages/manage/ManageHome.jsx';
import ManageHospitality from './pages/manage/ManageHospitality.jsx';
import ManageEvents from './pages/manage/ManageEvents.jsx';
import { MODULES } from './modules.js';

const COMING_SOON = MODULES.filter((m) => !['hospitality', 'entertainment', 'retail', 'finance'].includes(m.key));

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      <Route element={<ProtectedRoute />}>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="activity" element={<Activity />} />
          <Route path="profile" element={<Profile />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="hospitality" element={<HospitalityLayout />}>
            <Route index element={<HospitalityHome />} />
            <Route path="rooms/:id" element={<RoomDetail />} />
            <Route path="bookings" element={<MyBookings />} />
          </Route>
          <Route path="entertainment" element={<EntertainmentLayout />}>
            <Route index element={<EventsHome />} />
            <Route path="events/:id" element={<EventDetail />} />
            <Route path="tickets" element={<MyTickets />} />
          </Route>
          <Route path="finance" element={<FinanceLayout />}>
            <Route index element={<FinanceOverview />} />
            <Route path="expenses" element={<Expenses />} />
            <Route path="wallet" element={<Wallet />} />
          </Route>
          <Route path="retail" element={<RetailLayout />}>
            <Route index element={<Shop />} />
            <Route path="products/:id" element={<ProductDetail />} />
            <Route path="cart" element={<Cart />} />
            <Route path="checkout" element={<Checkout />} />
            <Route path="orders" element={<MyOrders />} />
            <Route path="orders/:id" element={<OrderDetail />} />
          </Route>
          <Route element={<ProtectedRoute roles={['admin', 'hospitality_operator', 'event_operator', 'retail_operator', 'finance_operator']} />}>
            <Route path="manage" element={<ManageLayout />}>
              <Route index element={<ManageHome />} />
              <Route element={<ProtectedRoute roles={['admin', 'hospitality_operator']} />}><Route path="hospitality" element={<ManageHospitality />} /></Route>
              <Route element={<ProtectedRoute roles={['admin', 'event_operator']} />}><Route path="events" element={<ManageEvents />} /></Route>
              <Route element={<ProtectedRoute roles={['admin', 'retail_operator']} />}><Route path="retail" element={<ManageRetail />} /></Route>
              <Route element={<ProtectedRoute roles={['admin', 'finance_operator']} />}><Route path="finance" element={<ManageFinance />} /></Route>
            </Route>
          </Route>
          {COMING_SOON.map((m) => (
            <Route key={m.key} path={m.key} element={<ModulePage module={m} />} />
          ))}
          <Route element={<ProtectedRoute role="admin" />}>
            <Route path="admin" element={<AdminOverview />} />
            <Route path="admin/users" element={<AdminUsers />} />
            <Route path="admin/audit" element={<AdminAudit />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
