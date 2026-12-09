// Fast standalone build target for exercising the native MCP transport.
import { spliceAgentServer } from '../src/agent-transport.ts';
spliceAgentServer(() => false).serve();
