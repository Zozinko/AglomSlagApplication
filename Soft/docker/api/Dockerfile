FROM node:22.16.0-bookworm-slim@sha256:048ed02c5fd52e86fda6fbd2f6a76cf0d4492fd6c6fee9e2c463ed5108da0e34 AS frontend
WORKDIR /repo/Soft/Frontend
ENV NEXT_TELEMETRY_DISABLED=1

COPY Soft/Frontend/package*.json ./
RUN npm ci

COPY Soft/Frontend/ ./
COPY Soft/AglomSlagServer/wwwroot/ ../AglomSlagServer/wwwroot/
COPY requests/examples/CalculateAglom.variables.json /repo/requests/examples/
COPY examples/import/monthly-xlsx/monthly-control.xlsx /repo/examples/import/monthly-xlsx/
COPY examples/import/monthly-json/monthly-2008-01.json /repo/examples/import/monthly-json/
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0.402-noble@sha256:747cbade5bfd918a175ac32f8f1d931edec2c7d0d5397a3de72eaef1ac1f66d2 AS build
WORKDIR /src

COPY Soft/global.json ./
COPY Soft/AglomSlagServer/AglomSlagServer.slnx AglomSlagServer/
COPY Soft/AglomSlagServer/*.csproj AglomSlagServer/
COPY Soft/DBStructure/*.csproj DBStructure/
COPY Soft/SlagModeSolver/SlagModeSolver.csproj SlagModeSolver/
COPY Soft/ReportImport/ReportImport.csproj ReportImport/

RUN dotnet restore AglomSlagServer/AglomSlagServer.slnx

COPY Soft/AglomSlagServer/ AglomSlagServer/
COPY Soft/DBStructure/ DBStructure/
COPY Soft/SlagModeSolver/ SlagModeSolver/
COPY Soft/ReportImport/ ReportImport/
COPY Soft/MathLibs/ MathLibs/

RUN dotnet publish AglomSlagServer/AglomSlagServer.csproj -c Release -o /app/publish --no-restore \
    && rm -rf /app/publish/wwwroot

FROM mcr.microsoft.com/dotnet/aspnet:10.0.13-noble@sha256:8af87eba5e7cdafb1514d7388be287365da97c132509e84dfe252ffd552398ca AS runtime
WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    libgfortran5 \
    libz-dev \
    libc6 && \
    rm -rf /var/lib/apt/lists/*

COPY --from=build /app/publish .
COPY --from=frontend /repo/Soft/Frontend/out/ ./wwwroot/

ENV ASPNETCORE_URLS=http://+:8080
ENV ASPNETCORE_ENVIRONMENT=Production

EXPOSE 8080

ENTRYPOINT ["dotnet", "AglomSlagServer.dll"]
