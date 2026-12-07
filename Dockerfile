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

# Download the Russian Trusted Root CA and Sub CAs directly from the official source
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates wget \
    && wget -q https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt \
       -O /usr/local/share/ca-certificates/russian_trusted_root_ca.crt \
    && wget -q https://gu-st.ru/content/lending/russian_trusted_sub_ca_pem.crt \
       -O /usr/local/share/ca-certificates/russian_trusted_sub_ca.crt \
    && update-ca-certificates \
    && rm -rf /var/lib/apt/lists/*

EXPOSE 8000
ENTRYPOINT ["dotnet", "IndexInvestment.Web.dll"]
