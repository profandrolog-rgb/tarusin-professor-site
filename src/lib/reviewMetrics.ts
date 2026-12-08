type PlatformReview = { rating?: string | null; review_count?: string | null };

export function calculatePlatformReviewMetrics(platforms: PlatformReview[]) {
  let totalReviews = 0;
  let ratedReviews = 0;
  let weightedRating = 0;
  for (const platform of platforms) {
    const count = Number(platform.review_count);
    if (!Number.isInteger(count) || count <= 0) continue;
    totalReviews += count;
    const rating = Number(platform.rating);
    if (!Number.isFinite(rating) || rating <= 0 || rating > 5) continue;
    ratedReviews += count;
    weightedRating += rating * count;
  }
  return { totalReviews, averageRating: ratedReviews ? weightedRating / ratedReviews : 0 };
}

export function calculatePatientReviewMetrics(reviews: { rating: number }[]) {
  const rated = reviews.filter(({ rating }) => Number.isFinite(rating) && rating > 0 && rating <= 5);
  return {
    averageRating: rated.length ? rated.reduce((sum, review) => sum + review.rating, 0) / rated.length : 0,
  };
}