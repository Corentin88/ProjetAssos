FROM ubuntu:24.04

# Carlito et Caladea (licence OFL) ont les métriques de Calibri et Cambria, polices Office les plus courantes :
# LibreOffice les substitue d'office, ce qui conserve les retours à la ligne et la mise en page.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 libreoffice-writer libreoffice-calc libreoffice-impress qpdf fonts-liberation \
       fonts-crosextra-carlito fonts-crosextra-caladea \
    && libreoffice --version \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o 10001 -g 10001 -m 0750 /run/document-worker
COPY document-worker/fonts.conf /etc/fonts/local.conf
WORKDIR /app
COPY document-worker/worker.py document-worker/validation.py ./
ENV PYTHONDONTWRITEBYTECODE=1 HOME=/tmp
USER 10001:10001
CMD ["python3", "/app/worker.py"]
