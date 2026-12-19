/** The page the person is on, sent with a question so "these" and "this" have something to point at (the server uses only known pages). */
export function pageField(): { page?: string } {
  return typeof window === 'undefined' || !window.location.pathname ? {} : { page: window.location.pathname };
}
