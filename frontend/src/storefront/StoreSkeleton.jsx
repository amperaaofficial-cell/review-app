export default function StoreSkeleton() {
  return (
    <div className="max-w-md w-full mx-auto" data-testid="store-loading" role="status" aria-label="Loading business page">
      <span className="sr-only">Loading business page…</span>
      <div aria-hidden="true">
        <div className="skel h-40 rounded-none" />
        <div className="px-4 -mt-8 flex gap-3 items-end">
          <div className="skel h-20 w-20 border-4 border-white" />
          <div className="skel h-6 w-40" />
        </div>
        <div className="px-4 mt-6 space-y-3">
          <div className="skel h-32" />
          <div className="skel h-12" />
          <div className="skel h-12" />
        </div>
      </div>
    </div>
  );
}
