// RBAC and User Scope guards for AI interactions and tool invocations.
const { unauthorized, forbidden } = require('../../utils/errors');

function requireUserScope(user, targetUserId) {
  if (!user || !user.id) {
    throw unauthorized('Authentication required');
  }
  // Admins can inspect across users, but standard customers are strictly locked to their own id
  if (user.roles?.includes('admin')) return true;
  if (Number(user.id) !== Number(targetUserId)) {
    throw forbidden('Access denied: You can only access your own data');
  }
  return true;
}

function checkToolPermission(toolName, user) {
  if (!user || !user.id) return false;

  // Read-only tools open to all authenticated users:
  const customerTools = [
    'searchRooms',
    'checkRoomAvailability',
    'getRoomDetails',
    'getCancellationPolicy',
    'searchEvents',
    'getEventDetails',
    'checkTicketAvailability',
    'searchProducts',
    'compareProducts',
    'getOrderStatus',
    'getMyOrders',
    'getMyBookings',
    'getMyTickets',
    'getExpenseSummary',
    'getRecentExpenses',
    'getWalletBalance',
    'getRecommendations',
  ];

  if (customerTools.includes(toolName)) {
    return true;
  }

  // Transactional / Action tools that require explicit confirmation:
  const transactionalTools = [
    'prepareRoomBooking',
    'prepareTicketReservation',
    'prepareCartCheckout',
    'prepareSimulatedTransfer',
  ];

  if (transactionalTools.includes(toolName)) {
    return true; // permitted to prepare, but execution requires confirmation
  }

  // Operator-specific tools
  const operatorTools = {
    manageProperties: ['hospitality_operator', 'admin'],
    manageEvents: ['event_operator', 'admin'],
    manageRetailInventory: ['retail_operator', 'admin'],
    viewFinanceLedgerSummary: ['finance_operator', 'admin'],
  };

  if (operatorTools[toolName]) {
    return user.roles?.some((r) => operatorTools[toolName].includes(r));
  }

  return false;
}

module.exports = {
  requireUserScope,
  checkToolPermission,
};
