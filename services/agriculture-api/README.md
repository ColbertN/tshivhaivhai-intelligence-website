# Public modelling preview API

This is the public inference service for the agriculture crop-image demonstration.
It accepts one JPEG, PNG or WEBP image and returns an exploratory prediction for
jute, maize, rice, sugarcane or wheat.

The service contains a small reviewed agriculture baseline artifact and a public
catalogue of the other modelling research lanes. Training data and research
notebooks remain outside the public website repository. Agriculture is the first
active public inference lane; the other catalogue entries remain roadmap cards
until their public inference contracts and packaged artifacts are approved.

## Endpoints

- `GET /api/health`
- `GET /api/models`
- `POST /api/models/agriculture-crop-image/image-score`

The POST body is JSON with `filename` and `image_base64` fields. The public web
page sends the image only to this service for the request; it is not stored by
the API.
