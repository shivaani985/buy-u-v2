import { Bone, Chart, Chips, Heading, Metrics, Rows, SkeletonRegion, Table, skeletonPanel } from "./Skeleton";

const panel = skeletonPanel + " space-y-3";

export function AdminDashboardLoading() {
  return (
    <SkeletonRegion label="admin dashboard" className="space-y-4">
      <Heading actions />
      <Chips count={5} />
      <Metrics />
      <div className="grid gap-4 lg:grid-cols-[7fr_5fr]"><Chart /><Chart ring /></div>
      <div className={panel}><Bone className="h-5 w-44" /><Rows /></div>
    </SkeletonRegion>
  );
}

export function AdminTableLoading({ label, columns, tabs = 0, metrics = 0 }: {
  label: string;
  columns?: number;
  tabs?: number;
  metrics?: number;
}) {
  return (
    <SkeletonRegion label={label} className="space-y-4">
      <Heading actions />
      {metrics > 0 && <Metrics count={metrics} />}
      {tabs > 0 && <Chips count={tabs} />}
      <Table columns={columns} />
    </SkeletonRegion>
  );
}

export function AdminFinancialLoading() {
  return (
    <SkeletonRegion label="financial overview" className="space-y-5">
      <Heading actions />
      <Metrics />
      <div className="grid gap-5 lg:grid-cols-[7fr_5fr]">
        <Chart />
        <div className={panel}><Bone className="h-5 w-36" /><Rows count={4} thumbnails={false} /></div>
      </div>
      <Table columns={5} filters={false} />
    </SkeletonRegion>
  );
}

export function EntrepreneurshipLoading() {
  return (
    <SkeletonRegion label="student entrepreneurship" className="space-y-5">
      <Heading actions />
      <Chips count={5} />
      <Metrics />
      <div className="grid gap-5 lg:grid-cols-2">
        <div className={panel}>
          <Bone className="h-5 w-48" />
          <Bone className="h-3.5 w-64" />
          <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
            <Bone className="h-28 rounded-2xl" />
            <Bone className="h-28 rounded-2xl" />
            <Bone className="h-28 rounded-2xl" />
            <Bone className="h-28 rounded-2xl" />
          </div>
        </div>
        <Chart ring />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <div className={panel}>
          <Bone className="h-5 w-44" />
          <Bone className="h-3.5 w-60" />
          <Bone className="h-20 rounded-2xl" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Bone className="h-24 rounded-2xl" />
            <Bone className="h-24 rounded-2xl" />
          </div>
          <Bone className="h-2.5 rounded-full" />
          <Bone className="h-8 w-full rounded-xl" />
        </div>
        <Table columns={3} />
      </div>
    </SkeletonRegion>
  );
}

export function AdminDisputesLoading() {
  return (
    <SkeletonRegion label="admin disputes" className="space-y-4">
      <Heading />
      <Metrics />
      <div className="grid items-start gap-4 lg:grid-cols-[2fr_3fr]">
        <div className={panel}><Bone className="h-10 rounded-xl" /><Rows count={5} /></div>
        <div className={panel}><Heading /><Chips count={3} /><Rows count={3} thumbnails={false} /></div>
      </div>
    </SkeletonRegion>
  );
}

export function AdminRewardsLoading() {
  return (
    <SkeletonRegion label="admin Rewards" className="space-y-4">
      <Heading actions />
      <div className={panel + " flex flex-wrap items-center justify-between gap-2"}>
        <Bone className="h-5 w-24" />
        <div className="flex w-full max-w-sm gap-2"><Bone className="h-7 flex-1 rounded-full" /><Bone className="h-7 flex-1 rounded-full" /><Bone className="h-7 flex-1 rounded-full" /></div>
      </div>
      <Metrics />
      <Chips count={2} />
      <Bone className="h-5 w-40" />
      <Bone className="h-11 w-full max-w-xs rounded-xl" />
      {Array.from({ length: 2 }, (_, index) => (
        <div key={index} className={panel}>
          <Heading actions />
          <Bone accent className="h-7 w-24" />
          <Metrics count={2} className="grid gap-3 sm:grid-cols-2" />
          <Bone className="h-4 w-1/2" />
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function RewardsLoading() {
  return (
    <SkeletonRegion label="points and coupons" className="mx-auto max-w-6xl space-y-4 px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <Heading />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,.95fr)_minmax(0,1.55fr)]">
        <div className={panel + " min-h-48"}>
          <Bone className="h-5 w-40" />
          <Bone accent className="h-12 w-32" />
          <Bone className="h-4 w-3/4" />
        </div>
        <div className={panel}>
          <Bone className="h-5 w-28" />
          <Metrics count={2} className="grid gap-3 sm:grid-cols-2" />
        </div>
      </div>
      <Chips count={3} />
      <div className="grid gap-4 md:grid-cols-2">
        <div className={panel}><Bone className="h-6 w-36" /><Rows count={2} /></div>
        <div className={panel}><Bone className="h-6 w-32" /><Rows count={2} /></div>
      </div>
      <div className={panel}><Bone className="h-5 w-32" /><Rows count={3} thumbnails={false} /></div>
    </SkeletonRegion>
  );
}

export function SellerOverviewLoading() {
  return (
    <SkeletonRegion label="seller overview" className="space-y-4">
      <Heading actions />
      <div className="grid gap-4 xl:grid-cols-12">
        <div className="min-w-0 space-y-4 xl:col-span-8">
          <Metrics className="grid gap-3.5 sm:grid-cols-2 2xl:grid-cols-4" />
          <Chart />
          <div className="grid gap-4 md:grid-cols-2">
            <div className={panel}><Bone className="h-5 w-36" /><Rows /></div>
            <div className={panel}><Bone className="h-5 w-28" /><Rows /></div>
          </div>
        </div>
        <div className="min-w-0 space-y-4 xl:col-span-4">
          <Chart ring />
          <div className={panel}><Bone className="h-5 w-32" /><Rows count={2} /></div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function SellerOrdersLoading() {
  return (
    <SkeletonRegion label="seller orders" className="space-y-4">
      <Heading />
      <Chips count={5} />
      <Table columns={6} />
    </SkeletonRegion>
  );
}

export function SellerReviewsLoading() {
  return (
    <SkeletonRegion label="seller reviews" className="space-y-4">
      <Heading />
      <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
        <div className={panel}><Bone accent className="h-10 w-28" /><Rows count={5} thumbnails={false} /></div>
        <div className={panel}><Chips count={3} /><Rows count={5} /></div>
      </div>
    </SkeletonRegion>
  );
}
