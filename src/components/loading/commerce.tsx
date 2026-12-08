import { Bone, Chips, Fields, Heading, Rows, SkeletonRegion, skeletonPanel } from "./Skeleton";
import { AuthLayout } from "@/components/auth/AuthLayout";

const memberFrame = "mx-auto max-w-[1320px] space-y-5 px-4 py-6 sm:px-6 lg:px-10";
const split = "grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,34%)]";
const panel = skeletonPanel + " space-y-3";

function OrderGroups({ count = 2 }: { count?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={panel}>
          <Bone className="h-5 w-40" />
          <Rows count={2} />
        </div>
      ))}
    </div>
  );
}

function Summary() {
  return (
    <div className={panel}>
      <Bone className="h-5 w-36" />
      <Rows count={3} thumbnails={false} />
      <Bone accent className="h-11 rounded-xl" />
    </div>
  );
}

function OrderProgress() {
  return (
    <div className={panel}>
      <Bone className="h-5 w-36" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="space-y-2">
            <Bone accent className="size-8 rounded-full" />
            <Bone className="h-3 w-4/5" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function CartLoading() {
  return (
    <SkeletonRegion label="shopping cart" className={memberFrame}>
      <Heading />
      <div className={split}><OrderGroups /><Summary /></div>
    </SkeletonRegion>
  );
}

export function CheckoutLoading() {
  return (
    <SkeletonRegion label="checkout review" className={memberFrame}>
      <Heading />
      <Chips count={3} />
      <div className={split}>
        <div className="space-y-4">
          <OrderGroups />
          <div className={panel}><Bone className="h-5 w-32" /><Fields count={2} /></div>
        </div>
        <div className="space-y-3">
          <div className={panel}><Bone className="h-5 w-28" /><Bone className="h-11 rounded-xl" /></div>
          <Summary />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function OrdersLoading() {
  return (
    <SkeletonRegion label="orders" className={memberFrame}>
      <Heading />
      <Chips count={5} />
      <div className="flex gap-2"><Bone className="h-10 w-full max-w-xs rounded-xl" /><Bone className="h-10 w-24 rounded-xl" /></div>
      <OrderGroups count={3} />
    </SkeletonRegion>
  );
}

function OrderDetail({ label, checkout = false, workspace = false }: {
  label: string;
  checkout?: boolean;
  workspace?: boolean;
}) {
  return (
    <SkeletonRegion label={label} className={workspace ? "space-y-4" : memberFrame}>
      <Bone className="h-4 w-28" />
      <Heading />
      <div className={split}>
        <div className="space-y-4">
          <OrderProgress />
          <OrderGroups count={checkout ? 2 : 1} />
          <div className={panel}><Bone className="h-5 w-36" /><Bone className="h-4 w-2/3" /><Bone className="h-4 w-3/4" /></div>
        </div>
        <div className="space-y-4">
          <Summary />
          <div className={panel}><Bone className="h-5 w-32" /><Bone className="h-4 w-4/5" /></div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function BuyerOrderLoading() { return <OrderDetail label="order details" />; }
export function CheckoutOrderLoading() { return <OrderDetail label="checkout order details" checkout />; }
export function SellerOrderLoading() { return <OrderDetail label="seller order details" workspace />; }

export function PaymentReturnLoading() {
  return (
    <SkeletonRegion label="payment result" className="mx-auto max-w-[640px] px-4 py-12 sm:px-6">
      <div className={panel}>
        <Bone className="size-10 rounded-full" />
        <Bone className="h-6 w-40" />
        <Bone className="h-4 w-full" />
        <Bone className="h-4 w-2/3" />
      </div>
    </SkeletonRegion>
  );
}

export function MessagesLoading() {
  return (
    <SkeletonRegion label="messages" className="mx-auto max-w-[1440px] space-y-4 px-3 py-4 sm:px-5 lg:px-6">
      <Heading />
      <div className="grid gap-4 lg:grid-cols-[minmax(260px,30%)_minmax(0,1fr)]">
        <div className={panel}><Bone className="h-10 rounded-xl" /><Rows count={6} /></div>
        <div className={panel + " hidden min-h-[480px] lg:flex lg:flex-col"}>
          <div className="flex items-center gap-3"><Bone className="size-10 rounded-full" /><Bone className="h-5 w-36" /></div>
          <Bone className="mt-8 h-12 w-1/2 rounded-2xl" />
          <Bone accent className="ml-auto h-12 w-2/5 rounded-2xl" />
          <Bone className="mt-auto h-11 rounded-xl" />
        </div>
      </div>
    </SkeletonRegion>
  );
}

function ListingForm({ editing = false }: { editing?: boolean }) {
  return (
    <SkeletonRegion label={editing ? "listing editor" : "listing form"} className="space-y-4">
      <Heading />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(250px,316px)]">
        <div className={panel}>
          <Bone className="h-5 w-40" />
          <Fields count={4} />
          <div className="grid grid-cols-3 gap-2">
            {Array.from({ length: 3 }, (_, index) => <Bone key={index} className="aspect-square rounded-xl" />)}
          </div>
        </div>
        <div className={panel}>
          <Bone className="h-5 w-32" />
          <Fields count={2} />
          <Bone accent className="h-11 rounded-xl" />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function CreateListingLoading() { return <ListingForm />; }
export function EditListingLoading() { return <ListingForm editing />; }

function AuthLoading({ label, title, accentWord, fields = 2, subtitle, showBrandLockup = false }: {
  label: string;
  title: string;
  accentWord?: string;
  fields?: number;
  subtitle: string;
  showBrandLockup?: boolean;
}) {
  return (
    <AuthLayout title={title} accentWord={accentWord} subtitle={subtitle} showBrandLockup={showBrandLockup}>
      <SkeletonRegion label={label} className="space-y-4">
        <Fields count={fields} />
        <Bone accent className="h-11 rounded-xl" />
      </SkeletonRegion>
    </AuthLayout>
  );
}

export function LoginLoading() {
  return <AuthLoading label="member sign-in" title="Sign in to" accentWord="Buy-U" subtitle="Use your official UMS student or staff account." />;
}

export function AdminLoginLoading() {
  return <AuthLoading label="admin sign-in" title="Sign in to" accentWord="Admin Portal" subtitle="Use your authorized Buy-U administrator account." />;
}

export function RegisterLoading() {
  return <AuthLoading label="registration" title="Create your" accentWord="Buy-U account" fields={4} subtitle="Register with your official UMS email address." />;
}

export function ResetPasswordLoading() {
  return <AuthLoading label="password reset" title="Choose a new" accentWord="Password" showBrandLockup subtitle="Enter a strong new password (at least 8 characters) to complete your account recovery." />;
}
