/**
 * Items of a check report worth showing. Left out are remarks that say nothing about the submission:
 * YouTube hides the video length from servers, and the live demo is not checked at all.
 */
export function visibleItems(report) {
  return (report?.items || []).filter((item) => item.code !== 'no_length' && !item.id.startsWith('demo_'));
}
