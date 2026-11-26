FROM mcr.microsoft.com/devcontainers/python:1-3.12-bookworm
# Use Debian's signed repositories for the OCR tools. The base image's Yarn
# apt source is unused because this project installs dependencies with npm.
RUN rm -f /etc/apt/sources.list.d/yarn.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg poppler-utils tesseract-ocr tesseract-ocr-jpn \
    && rm -rf /var/lib/apt/lists/*
