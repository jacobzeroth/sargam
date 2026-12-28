# Sargam YouTube Music lyrics backend — build context is this backend/ folder.
#   docker build -t sargam-ytmusic backend/
#   docker run -p 8787:8787 sargam-ytmusic
# Hosting platforms (Railway/Fly/VPS) inject PORT; server.py binds 0.0.0.0 then.
FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py .

EXPOSE 8787
CMD ["python", "server.py"]
