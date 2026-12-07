# syntax=docker/dockerfile:1

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY IndexInvestment.slnx .
COPY src/IndexInvestment.Core src/IndexInvestment.Core
COPY src/IndexInvestment.Web src/IndexInvestment.Web
RUN dotnet publish src/IndexInvestment.Web -c Release -o /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app

COPY --from=build /app/publish .

# --- Российские корневые сертификаты (с хоста) ---
COPY --from=cacerts Russian_Trusted_Root_CA.crt /usr/local/share/ca-certificates/Russian_Trusted_Root_CA.crt
COPY --from=cacerts Russian_Trusted_Sub_CA.crt /usr/local/share/ca-certificates/Russian_Trusted_Sub_CA.crt
COPY --from=cacerts Russian_Trusted_Sub_CA_2024.crt /usr/local/share/ca-certificates/Russian_Trusted_Sub_CA_2024.crt

RUN apt-get update && \
    apt-get install -y ca-certificates && \
    update-ca-certificates && \
    rm -rf /var/lib/apt/lists/*

# Binds to all interfaces inside the container; nginx is the only
# external entry point (see nginx.conf).
EXPOSE 8000
ENTRYPOINT ["dotnet", "IndexInvestment.Web.dll"]
