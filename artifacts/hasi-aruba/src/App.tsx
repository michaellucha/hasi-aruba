import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { I18nProvider } from '@/contexts/i18n-context';
import { AuthProvider, ProtectedRoute } from '@/contexts/auth-context';
import { OrgAuthProvider, RequireOrgAuth, useOrgAuth } from '@/contexts/org-auth-context';
import { Route, Switch, Router as WouterRouter, Redirect } from 'wouter';

// Public pages
import LandingPage from '@/pages/landing';
import ReviewPage from '@/pages/review';
import RequestPage from '@/pages/request';
// SEO landing pages
import MaintenanceArubaPage from '@/pages/seo/maintenance-aruba';
import HandymanArubaPage from '@/pages/seo/handyman-aruba';
import AcRepairArubaPage from '@/pages/seo/ac-repair-aruba';
import PlumbingArubaPage from '@/pages/services/plumbing';
import ElectricalServicesArubaPage from '@/pages/seo/electrical-services-aruba';
import PropertyMaintenanceArubaPage from '@/pages/seo/property-maintenance-aruba';
import VacationRentalMaintenanceArubaPage from '@/pages/seo/vacation-rental-maintenance-aruba';
import HasiDirectPublicPage from '@/pages/seo/hasi-direct-public';
import ForProvidersPage from '@/pages/seo/for-providers';
import StatusPage from '@/pages/status';
import ComparisonPage from '@/pages/comparison';
import HowItWorksPage from '@/pages/how-it-works';
import ServicesPage from '@/pages/services';
import ProvidersPage from '@/pages/providers';
import ProviderProfilePage from '@/pages/provider-profile';
import ApplyPage from '@/pages/apply';
import AboutPage from '@/pages/about';
import ContactPage from '@/pages/contact';
import TermsPage from '@/pages/terms';
import PrivacyPage from '@/pages/privacy';

// Provider portal
import ProviderLoginPage from '@/pages/provider/login';
import ProviderRegisterPage from '@/pages/provider/register';
import ForgotPasswordPage from '@/pages/provider/forgot-password';
import ResetPasswordPage from '@/pages/provider/reset-password';
import ProviderDashboardPage from '@/pages/provider/dashboard';
import ProviderInvitesPage from '@/pages/provider/invites';
import ProviderInviteDetailPage from '@/pages/provider/invite-detail';
import ProviderResponsesPage from '@/pages/provider/responses';
import ProviderJobsPage from '@/pages/provider/jobs';
import ProviderJobDetailPage from '@/pages/provider/job-detail';
import ProviderInvoicesPage from '@/pages/provider/invoices';
import ProviderEarningsPage from '@/pages/provider/earnings';
import ProviderBalancePage from '@/pages/provider/balance';
import ProviderStatementsPage from '@/pages/provider/statements';
import ProviderReviewsPage from '@/pages/provider/reviews';
import ProviderMyProfilePage from '@/pages/provider/profile';
import ProviderDirectPage from '@/pages/provider/direct';
import ProviderDirectDetailPage from '@/pages/provider/direct-detail';
import ProviderDirectInvoicesPage from '@/pages/provider/direct-invoices';
import ProviderDirectNewJobPage from '@/pages/provider/direct-new-job';
import ProviderMessagesPage from '@/pages/provider/messages';
import ProviderMoneyPage from '@/pages/provider/money';
import ProviderMePage from '@/pages/provider/me';

// Admin portal
import AdminLoginPage from '@/pages/admin/login';
import AdminDashboardPage from '@/pages/admin/dashboard';
import AdminRequestsPage from '@/pages/admin/requests';
import AdminProvidersPage from '@/pages/admin/providers';
import AdminJobsPage from '@/pages/admin/jobs';
import AdminJobDetailPage from '@/pages/admin/job-detail';
import AdminSettingsPage from '@/pages/admin/settings';
import AdminCategoriesPage from '@/pages/admin/categories';
import AdminAreasPage from '@/pages/admin/areas';
import AdminPricingPage from '@/pages/admin/pricing';
import AdminReviewsPage from '@/pages/admin/reviews';
import AdminStatementsPage from '@/pages/admin/statements';
import AdminBillingSummaryPage from '@/pages/admin/billing-summary';
import AdminWhatsAppQueuePage from '@/pages/admin/whatsapp-queue';
import AdminAuditLogsPage from '@/pages/admin/audit-logs';
import AdminEmailOutboxPage from '@/pages/admin/email-outbox';
import AdminDirectPage from '@/pages/admin/direct';
import AdminDirectClientOrgsPage from '@/pages/admin/direct-client-orgs';
import AdminPropertyOpsOrgDetailPage from '@/pages/admin/property-ops-org-detail';
import AdminDirectAssignmentDetailPage from '@/pages/admin/direct-assignment-detail';
import AdminDirectInvoicesPage from '@/pages/admin/direct-invoices';
import AdminDirectInvoiceDetailPage from '@/pages/admin/direct-invoice-detail';
import AdminDirectWhatsAppQueuePage from '@/pages/admin/direct-whatsapp-queue';
import AdminLuchaPropertiesPage from '@/pages/admin/lucha-properties';
import AdminReportedMessagesPage from '@/pages/admin/reported-messages';
import AdminJobChatPage from '@/pages/admin/job-chat';
import AdminMessagesPage from '@/pages/admin/messages';
import AdminHostfullyPage from '@/pages/admin/hostfully';
import AdminHostfullyReviewsPage from '@/pages/admin/hostfully-reviews';

// Org portal
import OrgLoginPage from '@/pages/org/login';
import OrgForgotPasswordPage from '@/pages/org/forgot-password';
import OrgResetPasswordPage from '@/pages/org/reset-password';
import OrgHomePage from '@/pages/org/home';
import OrgRequestsPage from '@/pages/org/requests';
import OrgNewRequestPage from '@/pages/org/new-request';
import OrgRequestDetailPage from '@/pages/org/request-detail';
import OrgMessagesPage from '@/pages/org/messages';
import OrgPropertiesPage from '@/pages/org/properties';
import OrgPropertyPassportPage from '@/pages/org/property-passport';
import OrgNotificationsPage from '@/pages/org/notifications';
import OrgAccountPage from '@/pages/org/account';
import OrgInvoicesPage from '@/pages/org/invoices';
import OrgInvoiceDetailPage from '@/pages/org/invoice-detail';
import OrgReviewsPage from '@/pages/org/reviews';

import MyRequestsPage from '@/pages/my-requests';
import FindRequestPage from '@/pages/find-request';
import ConfirmPage from '@/pages/confirm';
import AntiBypassPage from '@/pages/anti-bypass';
import GoogleCallbackPage from '@/pages/provider/google-callback';
import DesignSystemPage from '@/pages/design-system';
import ProofPage, { InvoiceProofPage } from '@/pages/proof';
import QuickLogPage from '@/pages/quick-log';
import NotFound from '@/pages/not-found';

// Customer portal
import AccountLoginPage from '@/pages/account/login';
import AccountRegisterPage from '@/pages/account/register';
import AccountGoogleCallbackPage from '@/pages/account/google-callback';
import AccountWhatsappLinkPage from '@/pages/account/wa-link';
import AccountDashboardPage from '@/pages/account/dashboard';
import AccountProfilePage from '@/pages/account/profile';
import AccountPropertiesPage from '@/pages/account/properties';
import PropertyDetailPage from '@/pages/account/property-detail';
import AccountMessagesPage from '@/pages/account/messages';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Application render failed', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const isOrgRoute = window.location.pathname.startsWith('/org');
    return (
      <main className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="max-w-sm text-center">
          <h1 className="text-xl font-semibold">
            {isOrgRoute ? 'This organization page could not load' : 'This page could not load'}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Your data is safe. Reload the page, or return to the organization dashboard.
          </p>
          <div className="mt-5 flex flex-col sm:flex-row justify-center gap-2">
            <button
              type="button"
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
              onClick={() => window.location.reload()}
            >
              Retry
            </button>
            {isOrgRoute && (
              <button
                type="button"
                className="rounded-md border px-4 py-2 text-sm font-medium"
                onClick={() => { window.location.href = '/org'; }}
              >
                Organization dashboard
              </button>
            )}
          </div>
        </div>
      </main>
    );
  }
}

/**
 * Root route: when the app is launched in standalone (installed) mode
 * and an org session is active, redirect directly to the org dashboard
 * so home-screen shortcuts always drop org users into Property Operations.
 */
function RootRoute() {
  const { isAuthenticated } = useOrgAuth();
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator &&
      (navigator as { standalone?: boolean }).standalone === true);

  if (isStandalone && isAuthenticated) {
    return <Redirect to="/org/home" />;
  }
  return <LandingPage />;
}

function Router() {
  return (
    <Switch>
      {/* Public routes */}
      <Route path="/" component={RootRoute} />
      <Route path="/request" component={RequestPage} />
      <Route path="/status/:token" component={StatusPage} />
      <Route path="/comparison/:token" component={ComparisonPage} />
      <Route path="/review/:token" component={ReviewPage} />
      <Route path="/how-it-works" component={HowItWorksPage} />
      <Route path="/services" component={ServicesPage} />
      <Route path="/providers" component={ProvidersPage} />
      <Route path="/providers/:id" component={ProviderProfilePage} />
      <Route path="/apply" component={ApplyPage} />
      <Route path="/about" component={AboutPage} />
      <Route path="/contact" component={ContactPage} />
      <Route path="/terms" component={TermsPage} />
      <Route path="/privacy" component={PrivacyPage} />
      {/* SEO landing pages */}
      <Route path="/maintenance-aruba" component={MaintenanceArubaPage} />
      <Route path="/handyman-aruba" component={HandymanArubaPage} />
      <Route path="/ac-repair-aruba" component={AcRepairArubaPage} />
      <Route path="/plumbing-aruba" component={PlumbingArubaPage} />
      <Route path="/services/plumbing" component={PlumbingArubaPage} />
      <Route path="/electrical-services-aruba" component={ElectricalServicesArubaPage} />
      <Route path="/property-maintenance-aruba" component={PropertyMaintenanceArubaPage} />
      <Route path="/vacation-rental-maintenance-aruba" component={VacationRentalMaintenanceArubaPage} />
      <Route path="/hasi-direct" component={HasiDirectPublicPage} />
      <Route path="/for-providers" component={ForProvidersPage} />
      <Route path="/my-requests" component={MyRequestsPage} />
      <Route path="/find-request" component={FindRequestPage} />
      <Route path="/confirm/:token" component={ConfirmPage} />
      <Route path="/anti-bypass/:token" component={AntiBypassPage} />
      {/* Video proof page — public, no login required */}
      <Route path="/proof/invoice/:token" component={InvoiceProofPage} />
      <Route path="/proof/:token" component={ProofPage} />
      {/* Hasi Direct quick-log link — public, session comes from the link token */}
      <Route path="/quick/:token" component={QuickLogPage} />
      <Route path="/provider/google-callback" component={GoogleCallbackPage} />
      {/* Private design-system preview — not linked in any nav */}
      <Route path="/design-system" component={DesignSystemPage} />

      {/* Provider portal */}
      {/* Bare /provider (the link we share with providers) goes to the portal home; signed out, that page sends them to login. */}
      <Route path="/provider"><Redirect to="/provider/dashboard" /></Route>
      <Route path="/provider/login" component={ProviderLoginPage} />
      <Route path="/provider/register" component={ProviderRegisterPage} />
      <Route path="/provider/forgot-password" component={ForgotPasswordPage} />
      <Route path="/provider/reset-password" component={ResetPasswordPage} />
      <Route path="/provider/dashboard">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderDashboardPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/invites/:token">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderInviteDetailPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/invites">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderInvitesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/responses">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderResponsesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/jobs/:id">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderJobDetailPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/jobs">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderJobsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/money">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderMoneyPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/me">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderMePage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/invoices">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderInvoicesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/earnings">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderEarningsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/balance">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderBalancePage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/statements">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderStatementsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/reviews">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderReviewsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/profile">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderMyProfilePage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/direct/invoices">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderDirectInvoicesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/direct/create">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderDirectNewJobPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/direct/:id">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderDirectDetailPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/direct">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderDirectPage />
        </ProtectedRoute>
      </Route>
      {/* Provider messages inbox — deep-link route must come BEFORE the base route */}
      <Route path="/provider/messages/:conversationId">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderMessagesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/provider/messages">
        <ProtectedRoute requiredRole="provider" redirectTo="/provider/login">
          <ProviderMessagesPage />
        </ProtectedRoute>
      </Route>

      {/* Admin portal */}
      <Route path="/admin/login" component={AdminLoginPage} />
      <Route path="/admin">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminDashboardPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/requests">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminRequestsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/providers">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminProvidersPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/jobs/:id">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminJobDetailPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/jobs">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminJobsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/settings">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminSettingsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/categories">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminCategoriesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/areas">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminAreasPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/pricing">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminPricingPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/reviews">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminReviewsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/billing">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminBillingSummaryPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/statements">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminStatementsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/whatsapp-queue">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminWhatsAppQueuePage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/audit-logs">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminAuditLogsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/email-outbox">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminEmailOutboxPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/direct/client-orgs">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminDirectClientOrgsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/property-ops/orgs/:orgId">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminPropertyOpsOrgDetailPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/hostfully/reviews">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminHostfullyReviewsPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/hostfully">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminHostfullyPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/direct/invoices/:id">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminDirectInvoiceDetailPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/direct/invoices">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminDirectInvoicesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/direct/assignments/:id">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminDirectAssignmentDetailPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/direct-whatsapp-queue">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminDirectWhatsAppQueuePage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/direct">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminDirectPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/properties/lucha">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminLuchaPropertiesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/reported-messages">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminReportedMessagesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/messages">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminMessagesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/admin/conversations/:jobId">
        <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
          <AdminJobChatPage />
        </ProtectedRoute>
      </Route>

      {/* Org portal — public routes */}
      <Route path="/org/login" component={OrgLoginPage} />
      <Route path="/org/forgot-password" component={OrgForgotPasswordPage} />
      <Route path="/org/reset-password" component={OrgResetPasswordPage} />
      {/* Org portal — protected routes */}
      <Route path="/org/requests/new">
        <RequireOrgAuth>
          <OrgNewRequestPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/requests/:id">
        <RequireOrgAuth>
          <OrgRequestDetailPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/requests">
        <RequireOrgAuth>
          <OrgRequestsPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/messages/:conversationId">
        <RequireOrgAuth>
          <OrgMessagesPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/messages">
        <RequireOrgAuth>
          <OrgMessagesPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/properties/:id">
        <RequireOrgAuth>
          <OrgPropertyPassportPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/properties">
        <RequireOrgAuth>
          <OrgPropertiesPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/reviews">
        <RequireOrgAuth>
          <OrgReviewsPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/notifications">
        <RequireOrgAuth>
          <OrgNotificationsPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/account">
        <RequireOrgAuth>
          <OrgAccountPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/invoices/:id">
        <RequireOrgAuth>
          <OrgInvoiceDetailPage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org/invoices">
        <RequireOrgAuth>
          <OrgInvoicesPage />
        </RequireOrgAuth>
      </Route>
      {/* /org/home is the canonical deep-link for the home-screen shortcut */}
      <Route path="/org/home">
        <RequireOrgAuth>
          <OrgHomePage />
        </RequireOrgAuth>
      </Route>
      <Route path="/org">
        <RequireOrgAuth>
          <OrgHomePage />
        </RequireOrgAuth>
      </Route>

      {/* Customer portal */}
      <Route path="/account/login" component={AccountLoginPage} />
      <Route path="/account/register" component={AccountRegisterPage} />
      <Route path="/account/google-callback" component={AccountGoogleCallbackPage} />
      {/* One-time sign-in link sent by the Hasi bot in the customer's WhatsApp chat */}
      <Route path="/account/wa/:token" component={AccountWhatsappLinkPage} />
      <Route path="/account/properties/:id">
        <ProtectedRoute requiredRole="customer" redirectTo="/account/login">
          <PropertyDetailPage />
        </ProtectedRoute>
      </Route>
      <Route path="/account/properties">
        <ProtectedRoute requiredRole="customer" redirectTo="/account/login">
          <AccountPropertiesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/account/profile">
        <ProtectedRoute requiredRole="customer" redirectTo="/account/login">
          <AccountProfilePage />
        </ProtectedRoute>
      </Route>
      <Route path="/account/messages/:conversationId">
        <ProtectedRoute requiredRole="customer" redirectTo="/account/login">
          <AccountMessagesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/account/messages">
        <ProtectedRoute requiredRole="customer" redirectTo="/account/login">
          <AccountMessagesPage />
        </ProtectedRoute>
      </Route>
      <Route path="/account">
        <ProtectedRoute requiredRole="customer" redirectTo="/account/login">
          <AccountDashboardPage />
        </ProtectedRoute>
      </Route>

      {/* 404 */}
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <AuthProvider>
          <OrgAuthProvider>
            <TooltipProvider>
              <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
                <AppErrorBoundary>
                  <Router />
                </AppErrorBoundary>
              </WouterRouter>
              <Toaster />
            </TooltipProvider>
          </OrgAuthProvider>
        </AuthProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}

export default App;
