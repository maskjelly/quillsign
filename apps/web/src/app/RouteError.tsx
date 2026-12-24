import { isRouteErrorResponse, Link, useRouteError } from 'react-router'

export function RouteError() {
  const error = useRouteError()
  const message = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : 'Something went wrong on this page.'
  if (!isRouteErrorResponse(error)) console.error(error)
  return (
    <main className="qs-in-progress" role="alert">
      <h1>We hit a problem</h1>
      <p>
        {message} <Link to="/">Go to Quillsign</Link>
      </p>
    </main>
  )
}
