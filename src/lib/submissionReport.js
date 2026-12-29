const isStreamlit = (address) => /^https:\/\/([^/?#]+\.)?streamlit\.app([/?#]|$)/i.test(String(address || '').trim());

/**
 * Items of a check report worth showing. Left out are remarks that say nothing about the submission:
 * YouTube hides the video length from servers, and Streamlit answers a client without cookies
 * with an endless redirect, so a working demo looks closed to the check.
 */
export function visibleItems(report, links) {
  return (report?.items || []).filter((item) => item.code !== 'no_length'
    && !(item.code === 'demo_silent' && isStreamlit(links?.demo_url)));
}
