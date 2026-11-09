// AI Insights and Financial Analytics Service (Simulated demo data only)
const { pool } = require('../../config/db');

async function getSpendingInsights(user) {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;
  const prevMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  const prevYear = currentMonth === 1 ? currentYear - 1 : currentYear;

  // 1. Current month expenses by category
  const [currentCategories] = await pool.query(
    `SELECT c.name, COALESCE(SUM(e.amount), 0) AS total, COUNT(e.id) AS count
     FROM expense_categories c
     LEFT JOIN expenses e ON e.category_id = c.id
       AND e.user_id = ?
       AND YEAR(e.expense_date) = ?
       AND MONTH(e.expense_date) = ?
     WHERE c.user_id IS NULL OR c.user_id = ?
     GROUP BY c.id, c.name
     HAVING total > 0
     ORDER BY total DESC`,
    [user.id, currentYear, currentMonth, user.id]
  );

  // 2. Previous month total
  const [[prevTotalRow]] = await pool.query(
    `SELECT COALESCE(SUM(amount), 0) AS total
     FROM expenses
     WHERE user_id = ?
       AND YEAR(expense_date) = ?
       AND MONTH(expense_date) = ?`,
    [user.id, prevYear, prevMonth]
  );

  // 3. Current month total
  const currentTotal = currentCategories.reduce((sum, c) => sum + Number(c.total), 0);
  const prevTotal = Number(prevTotalRow?.total || 0);

  // 4. Activity across super app
  const [[hbCount]] = await pool.query(
    `SELECT COUNT(*) AS n FROM hotel_bookings WHERE user_id = ? AND status = 'CONFIRMED'`,
    [user.id]
  );
  const [[erCount]] = await pool.query(
    `SELECT COUNT(*) AS n FROM event_reservations WHERE user_id = ? AND status = 'RESERVED'`,
    [user.id]
  );
  const [[orderCount]] = await pool.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS spent FROM orders WHERE user_id = ? AND status != 'CANCELLED'`,
    [user.id]
  );

  // 5. Generate intelligent insights & financial tips
  const tips = [];
  if (currentCategories.length > 0) {
    const topCat = currentCategories[0];
    const topPct = currentTotal > 0 ? Math.round((Number(topCat.total) / currentTotal) * 100) : 0;
    tips.push({
      type: 'CATEGORY_FOCUS',
      title: `Highest Spending in ${topCat.name}`,
      description: `${topCat.name} accounts for ${topPct}% (₹${Number(topCat.total).toFixed(2)}) of your expenses this month.`,
    });
  }

  if (prevTotal > 0) {
    const diff = currentTotal - prevTotal;
    const diffPct = Math.round((diff / prevTotal) * 100);
    if (diff > 0) {
      tips.push({
        type: 'TREND_UP',
        title: 'Spending Increased',
        description: `Your spending is up ${diffPct}% compared to last month (₹${currentTotal.toFixed(2)} vs ₹${prevTotal.toFixed(2)}).`,
      });
    } else if (diff < 0) {
      tips.push({
        type: 'TREND_DOWN',
        title: 'Spending Reduced',
        description: `Great job! You spent ${Math.abs(diffPct)}% less than last month.`,
      });
    }
  }

  tips.push({
    type: 'CROSS_SECTOR',
    title: 'Super App Activity Summary',
    description: `You have ${hbCount.n} active hotel bookings, ${erCount.n} upcoming event reservations, and ${orderCount.n} retail orders.`,
  });

  return {
    notice: 'SIMULATED - All financial figures and transactions in TSSA are for demonstration purposes only. No real money moves.',
    summary: {
      currentMonth,
      currentYear,
      currentTotal: currentTotal.toFixed(2),
      previousMonthTotal: prevTotal.toFixed(2),
      topCategory: currentCategories[0]?.name || 'None',
      categoryBreakdown: currentCategories.map((c) => ({
        name: c.name,
        amount: Number(c.total).toFixed(2),
        percentage: currentTotal > 0 ? Math.round((Number(c.total) / currentTotal) * 100) : 0,
        count: c.count,
      })),
    },
    superAppEngagement: {
      activeHotelBookings: Number(hbCount.n),
      activeEventReservations: Number(erCount.n),
      retailOrders: Number(orderCount.n),
      retailSpent: Number(orderCount.spent).toFixed(2),
    },
    tips,
  };
}

module.exports = {
  getSpendingInsights,
};

