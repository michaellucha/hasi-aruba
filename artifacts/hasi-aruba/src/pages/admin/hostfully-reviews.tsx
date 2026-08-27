import { useLocation, useSearch } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { ReviewDashboard, Review } from '@/components/reviews/ReviewDashboard';
import { useAuth } from '@/contexts/auth-context';

export default function AdminHostfullyReviewsPage() {
  const { token } = useAuth();
  const [, navigate] = useLocation();
  const searchString = useSearch();
  const searchParams = new URLSearchParams(searchString);
  const propertyId = searchParams.get('propertyId');

  const createRequest = (review: Review) => {
    sessionStorage.setItem('hasi:review-request-draft', JSON.stringify({
      reviewId: review.id,
      propertyId: review.propertyId,
      propertyName: review.propertyName,
      suggestedCategoryId: review.suggestedCategoryId,
    }));
    navigate('/admin/direct');
  };

  return (
    <AdminLayout>
      <div className="max-w-4xl">
        <div className="mb-6">
          <h1 className="text-2xl font-bold font-display" style={{ color: '#062B4F' }}>
            Hostfully Reviews
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Monitor guest reviews and turn feedback into actionable maintenance requests.
          </p>
        </div>
        
        <ReviewDashboard 
          apiBaseUrl="/api/admin/hostfully/reviews"
          token={token}
          onCreateRequest={createRequest}
          propertyId={propertyId}
        />
      </div>
    </AdminLayout>
  );
}
