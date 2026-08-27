import { useLocation, useSearch } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { ReviewDashboard, Review } from '@/components/reviews/ReviewDashboard';
import { useOrgAuth } from '@/contexts/org-auth-context';

export default function OrgReviewsPage() {
  const { token } = useOrgAuth();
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
    navigate('/org/requests/new');
  };

  return (
    <OrgLayout title="Reviews">
      <div className="container mx-auto px-4 sm:px-6 max-w-4xl py-6 sm:py-8">
        <ReviewDashboard 
          apiBaseUrl="/api/org/reviews"
          token={token}
          onCreateRequest={createRequest}
          propertyId={propertyId}
        />
      </div>
    </OrgLayout>
  );
}
