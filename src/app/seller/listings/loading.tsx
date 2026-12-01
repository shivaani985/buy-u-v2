export default function SellerListingsLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading your listings"
      className="space-y-4"
    >
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-[116px] animate-pulse rounded-[18px] border border-[#ECEAF2] bg-white p-5"
          />
        ))}
      </div>
      <div className="flex gap-2.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-10 w-32 animate-pulse rounded-xl bg-white border border-[#ECEAF2]"
          />
        ))}
      </div>
      <div className="h-[460px] animate-pulse rounded-[20px] border border-[#ECEAF2] bg-white" />
    </div>
  );
}
