# Public agriculture image API

This is the public inference service for the agriculture crop-image demonstration.
It accepts one JPEG, PNG or WEBP image and returns an exploratory prediction for
jute, maize, rice, sugarcane or wheat.

The service contains a small reviewed baseline artifact. Training images and the
research notebook remain outside the public website repository. The result is not
a crop-disease, yield or agronomy diagnosis.

## Endpoints

- `GET /api/health`
- `GET /api/models`
- `POST /api/models/agriculture-crop-image/image-score`

The POST body is JSON with `filename` and `image_base64` fields. The public web
page sends the image only to this service for the request; it is not stored by
the API.
