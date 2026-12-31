export default function BillingLoading() {
  return (
    <div className="animate-pulse space-y-6 p-2">
      {/* Header */}
      <div className="space-y-2">
        <div className="bg-muted h-9 w-44 rounded-xl" />
        <div className="bg-muted h-4 w-80 rounded-lg opacity-60" />
      </div>

      {/* Plan card */}
      <div className="bg-card border-border space-y-5 rounded-2xl border p-6">
        <div className="flex items-start justify-between">
          <div className="space-y-2">
            <div className="bg-muted h-3 w-20 rounded" />
            <div className="bg-muted h-7 w-32 rounded-lg" />
          </div>
          <div className="bg-muted h-8 w-24 rounded-xl" />
        </div>

        <div className="bg-border h-px w-full rounded" />

        {/* Features list */}
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3">
              <div className="bg-muted size-4 shrink-0 rounded-full" />
              <div className="bg-muted h-3 rounded" style={{ width: `${[55, 70, 45, 60][i]}%` }} />
            </div>
          ))}
        </div>
      </div>

      {/* Invoice history */}
      <div className="bg-card border-border overflow-hidden rounded-2xl border">
        <div className="border-border border-b px-5 py-4">
          <div className="bg-muted h-5 w-36 rounded" />
        </div>
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="border-border flex items-center justify-between border-b px-5 py-3.5 last:border-0">
            <div className="bg-muted h-3 w-28 rounded" />
            <div className="bg-muted h-3 w-16 rounded" />
            <div className="bg-muted h-5 w-14 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
