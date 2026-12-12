# Public modelling preview API

This is the public inference service for the agriculture crop-image demonstration.
It accepts one JPEG, PNG or WEBP image and returns an exploratory prediction for
the audited open-image research catalogue. The current bundle contains nine
focused crop and fruit classes selected after validation review; other collected
classes remain excluded from the active training manifest.

The service contains a reviewed agriculture baseline artifact and a public
catalogue of the other modelling research lanes. Training data and research
notebooks remain outside the public website repository. The mixed crop/fruit
holdout is intentionally reported in the API metadata and is research evidence,
not a verified identification claim.

The runtime versions are pinned to match the packaged scikit-learn artifact;
changing scikit-learn requires retraining and repackaging the model.

## Endpoints

- `GET /api/health`
- `GET /api/models`
- `POST /api/models/agriculture-crop-image/image-score`

The POST body is JSON with `filename` and `image_base64` fields. The public web
page sends the image only to this service for the request; it is not stored by
the API.
