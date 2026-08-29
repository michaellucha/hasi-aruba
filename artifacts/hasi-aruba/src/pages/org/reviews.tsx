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
    <OrgLayout title="Reviews" maxWidth="max-w-5xl">
      <ReviewDashboard 
        apiBaseUrl="/api/org/reviews"
        token={token}
        onCreateRequest={createRequest}
        propertyId={propertyId}
      />
    </OrgLayout>
  );
}
