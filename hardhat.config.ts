import type { HardhatUserConfig } from "hardhat/config";
import hardhatVerify from "@nomicfoundation/hardhat-verify";
import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { configVariable } from "hardhat/config";
import "dotenv/config";

const config: HardhatUserConfig = {
  plugins: [hardhatToolboxViemPlugin, hardhatVerify],
  solidity: {
    profiles: {
      default: {
        version: "0.8.30"
      },
      production: {
        version: "0.8.30",
        settings: {
          optimizer: {
            enabled: true,
            runs: 20000
          }
        }
      }
    }
  },
  networks: {
    baseFork: {
      type: "edr-simulated",
      forking: {
        url: process.env.RPC_BASE!,
        blockNumber: 39501366 // Dec-15-2025 09:47:59 AM +UTC
      },
      initialBaseFeePerGas: 100000
    },
    base: {
      type: "http",
      chainType: "l1",
      url: configVariable("RPC_BASE"),
      accounts: [configVariable("DEPLOYER_KEY")]
    }
  },
  verify: {
    etherscan: {
      apiKey: configVariable("BASESCAN_API_KEY")
    }
  }
};

export default config;
