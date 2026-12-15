import { CsvFileConnector } from './connectors/csv-file.connector.js';
import { ExcelFileConnector } from './connectors/excel-file.connector.js';
import { GraphQlConnector } from './connectors/graphql.connector.js';
import { JsonFileConnector } from './connectors/json-file.connector.js';
import { RestApiConnector } from './connectors/rest-api.connector.js';
import { SftpConnector } from './connectors/sftp.connector.js';
import { SimulatedBillingConnector } from './connectors/simulated-billing.connector.js';
import { SimulatedCrmConnector } from './connectors/simulated-crm.connector.js';
import { SimulatedFsmConnector } from './connectors/simulated-fsm.connector.js';
import { SimulatedMeteringConnector } from './connectors/simulated-metering.connector.js';
import { WebhookReceiverConnector } from './connectors/webhook.connector.js';
import { ConnectorError } from './errors.js';
import type { ConnectorType, MunicipalConnector } from './types.js';

/**
 * Registry of installed MunicipalConnector implementations keyed by ConnectorType.
 * Additional protocol adapters (GraphQL, SFTP, Excel, SOAP, SAP OData, ArcGIS, OGC, MQTT)
 * plug in cleanly without changing API or worker orchestration.
 */
export class ConnectorRegistry {
  private readonly connectors = new Map<ConnectorType, MunicipalConnector<never>>();

  constructor(initial: readonly MunicipalConnector<never>[] = []) {
    for (const connector of initial) {
      this.register(connector);
    }
  }

  register<TConfig>(connector: MunicipalConnector<TConfig>): void {
    this.connectors.set(connector.connectorType, connector);
  }

  get<TConfig = Record<string, unknown>>(type: ConnectorType): MunicipalConnector<TConfig> {
    const found = this.connectors.get(type);
    if (!found) {
      throw new ConnectorError(
        'UNSUPPORTED_CONNECTOR',
        `No connector implementation is registered for connectorType "${type}".`,
        { retryable: false },
      );
    }
    return found;
  }

  has(type: ConnectorType): boolean {
    return this.connectors.has(type);
  }

  listRegisteredTypes(): ConnectorType[] {
    return [...this.connectors.keys()].sort();
  }
}

export function createDefaultConnectorRegistry(): ConnectorRegistry {
  return new ConnectorRegistry([
    new RestApiConnector(),
    new GraphQlConnector(),
    new WebhookReceiverConnector(),
    new CsvFileConnector(),
    new ExcelFileConnector(),
    new JsonFileConnector(),
    new SftpConnector(),
    new SimulatedCrmConnector(),
    new SimulatedFsmConnector(),
    new SimulatedBillingConnector(),
    new SimulatedMeteringConnector(),
  ]);
}
