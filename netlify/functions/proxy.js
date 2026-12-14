const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': '*',
};

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }

  const targetUrl = event.queryStringParameters && event.queryStringParameters.url;
  if (!targetUrl) {
    return { statusCode: 400, headers: CORS_HEADERS, body: 'Missing url query parameter' };
  }

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return { statusCode: 400, headers: CORS_HEADERS, body: 'Invalid target URL' };
  }

  const forwardHeaders = {};
  if (event.headers.range) forwardHeaders.range = event.headers.range;
  if (event.headers['content-type']) forwardHeaders['content-type'] = event.headers['content-type'];
  if (event.headers.authorization) forwardHeaders.authorization = event.headers.authorization;

  try {
    const response = await fetch(parsed.toString(), {
      method: event.httpMethod,
      headers: forwardHeaders,
      body:
        event.httpMethod === 'POST' && event.body
          ? event.isBase64Encoded
            ? Buffer.from(event.body, 'base64')
            : event.body
          : undefined,
      redirect: 'follow',
    });

    const buffer = Buffer.from(await response.arrayBuffer());
    const respHeaders = { ...CORS_HEADERS };
    const contentType = response.headers.get('content-type');
    if (contentType) respHeaders['Content-Type'] = contentType;
    const contentRange = response.headers.get('content-range');
    if (contentRange) respHeaders['Content-Range'] = contentRange;

    return {
      statusCode: response.status,
      headers: respHeaders,
      body: buffer.toString('base64'),
      isBase64Encoded: true,
    };
  } catch (err) {
    return {
      statusCode: 502,
      headers: CORS_HEADERS,
      body: `Proxy error: ${err.message}`,
    };
  }
};
