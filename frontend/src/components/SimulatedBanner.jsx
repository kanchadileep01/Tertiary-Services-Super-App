// PRD 7.1 / 14.2: finance screens must always show this notice.
export default function SimulatedBanner() {
  return (
    <div className="sim-banner" role="note">
      <strong>SIMULATED — NO REAL MONEY.</strong> Balances and transactions here are demo records. Nothing is sent to a bank or payment provider.
    </div>
  );
}
