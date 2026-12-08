import { describe, expect, it } from "vitest";
import { reviews } from "@/components/ReviewsSection";
import { calculatePatientReviewMetrics, calculatePlatformReviewMetrics } from "@/lib/reviewMetrics";

describe("remaining review metrics", () => {
  it("counts only the remaining platforms and weights their ratings by review count", () => {
    const metrics = calculatePlatformReviewMetrics([
      { rating: "5.0", review_count: "31" },
      { rating: "4.7", review_count: "47" },
    ]);
    expect(metrics.totalReviews).toBe(78);
    expect(metrics.averageRating).toBeCloseTo((5 * 31 + 4.7 * 47) / 78);
    expect(metrics.averageRating.toFixed(2)).toBe("4.82");
  });

  it("recalculates when remaining platform data changes", () => {
    expect(calculatePlatformReviewMetrics([{ rating: "4", review_count: "12" }])).toEqual({ totalReviews: 12, averageRating: 4 });
    expect(calculatePlatformReviewMetrics([])).toEqual({ totalReviews: 0, averageRating: 0 });
  });

  it("does not turn missing or invalid platform ratings into a zero-star vote", () => {
    expect(calculatePlatformReviewMetrics([
      { rating: "5", review_count: "3" },
      { rating: null, review_count: "7" },
      { rating: "9", review_count: "2" },
      { rating: "4", review_count: "bad" },
    ])).toEqual({ totalReviews: 12, averageRating: 5 });
  });

  it("derives patient scores from the actual reviews", () => {
    expect(calculatePatientReviewMetrics([{ rating: 5 }, { rating: 4 }, { rating: 3 }])).toEqual({ averageRating: 4 });
    expect(calculatePatientReviewMetrics([])).toEqual({ averageRating: 0 });
  });

  it("keeps only the approved patient review sources and preserves the 78 other records", () => {
    expect(reviews).toHaveLength(78);
    expect([...new Set(reviews.map(review => review.source))].sort()).toEqual([
      "Клиника доктора Матара", "Докту", "ПроДокторов", "Яндекс",
    ].sort());
    expect(calculatePatientReviewMetrics(reviews).averageRating).toBeCloseTo(reviews.reduce((sum, review) => sum + review.rating, 0) / 78);
  });
});